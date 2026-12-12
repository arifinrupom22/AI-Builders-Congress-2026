/**
 * One AI Teacher answer, on its own page.
 *
 * Asking and reading are different jobs. The ask page holds the composer and the
 * list of questions already asked; this page holds exactly one answer, the
 * question it belongs to, and the evidence behind it. Nothing else competes for
 * the column: no scrolling thread, no question list above it, no composer
 * between the student and the explanation.
 *
 * The page is reached as `#/chat/answer?session=<id>&m=<message index>`.
 * `read=1` asks for the answer to be spoken as soon as it opens, and `fresh=1`
 * marks an answer that was just written, so only that one is typed out.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { navigate } from '../lib/router.jsx';
import { Icon } from '../components/Icons.jsx';
import { RichText } from '../lib/markdown.jsx';
import { Badge, Button, Card, EmptyState, ErrorPanel, Spinner, SourceCard } from '../components/ui.jsx';
import {
  VOICE_LANGUAGE_OPTIONS,
  preferredSpeechLanguage,
  primeSpeechSynthesis,
  rememberedVoiceLanguage,
  rememberVoiceLanguage,
  requestMicrophoneAccess,
  speakText,
  speechRecognitionSupported,
  speechSynthesisSupported,
  startDictation,
  stopSpeaking,
} from '../lib/voice.js';
import { formatRelative, pluralise, truncate } from '../lib/format.js';

const NO_BANGLA_VOICE =
  'No Bangla voice in this browser, so a Bangla answer cannot be read aloud here — an English voice would just read the Bangla letters as nonsense. Microsoft Edge has free Bangla voices built in: open this site in Edge and Listen works. English answers still play here.';

const KIND_LABELS = {
  grounded: { tone: 'success', label: 'Grounded in your material' },
  general: { tone: 'neutral', label: 'General knowledge' },
  chat: { tone: 'neutral', label: 'Conversation' },
  insufficient_material: { tone: 'warning', label: 'Your material does not cover this' },
  no_materials: { tone: 'warning', label: 'Library empty' },
  ai_unavailable: { tone: 'warning', label: 'The AI service did not answer' },
};

function SourceModal({ citation, onClose }) {
  if (!citation) return null;
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={`Source ${citation.id}`}>
      <button type="button" className="modal__scrim" aria-label="Close source" onClick={onClose} />
      <div className="modal__panel">
        <header className="modal__head">
          <div>
            <span className="modal__eyebrow">Retrieved passage {citation.id}</span>
            <h2 className="modal__title">{citation.documentName}</h2>
            <p className="modal__sub">
              page {citation.pageNumber}
              {citation.heading ? ` · ${citation.heading}` : ''}
              {typeof citation.relevance === 'number' ? ` · relevance ${citation.relevance.toFixed(2)}` : ''}
            </p>
          </div>
          <Button variant="ghost" size="sm" icon="close" onClick={onClose}>
            Close
          </Button>
        </header>
        <p className="modal__text">{citation.snippet}</p>
        <p className="muted-xs">
          This is the exact text the answer was allowed to use. Open My Materials to read the surrounding pages.
        </p>
      </div>
    </div>
  );
}

function AnswerMeta({ message }) {
  const kind = KIND_LABELS[message.kind] ?? null;
  const webSources = message.live?.results ?? [];
  return (
    <div className="answer__meta">
      {kind ? <Badge tone={kind.tone}>{kind.label}</Badge> : null}
      <Badge
        tone={message.generationMode === 'live' ? 'success' : 'neutral'}
        icon={message.generationMode === 'instant' ? 'check' : message.generationMode === 'live' ? 'sparkles' : 'shield'}
      >
        {message.generationMode === 'instant'
          ? 'Instant reply'
          : message.generationMode === 'live'
            ? 'Model answer'
            : 'Local extractive answer'}
      </Badge>
      {message.mode ? <span className="msg__mode">{String(message.mode).replace(/_/g, ' ')}</span> : null}
      {webSources.length ? (
        <Badge tone="success" icon="globe">
          Live web
        </Badge>
      ) : null}
      <span className="msg__time">{formatRelative(message.createdAt)}</span>
    </div>
  );
}

export default function AnswerPage({ route }) {
  const { notify, config, language } = useApp();
  const sessionParam = route?.params?.get('session');
  const requestedIndex = Number(route?.params?.get('m'));
  const fresh = route?.params?.get('fresh') === '1';
  const wantsRead = route?.params?.get('read') === '1';

  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(Boolean(sessionParam));
  const [error, setError] = useState(null);
  const [source, setSource] = useState(null);
  const [speakingId, setSpeakingId] = useState(null);
  const [voiceNotice, setVoiceNotice] = useState(null);
  const [reveal, setReveal] = useState(null);
  // One picture per answer: a real Commons image where one exists, otherwise a
  // generated diagram. Loaded after the answer, so text never waits for it.
  const [picture, setPicture] = useState(null);
  const [followUp, setFollowUp] = useState('');
  const [asking, setAsking] = useState(false);
  // The follow-up answer as it is written, shown while the student waits.
  const [liveFollowUp, setLiveFollowUp] = useState('');
  // The voice language is one setting for both directions: it is what the
  // browser listens in and what it reads answers out in, so asking a follow-up
  // and hearing the answer do not disagree about the language.
  const [speechLang, setSpeechLang] = useState(() => rememberedVoiceLanguage());
  const [listening, setListening] = useState(false);
  const [listeningLanguage, setListeningLanguage] = useState(null);
  const [dictationNotice, setDictationNotice] = useState(null);
  const [requestingMic, setRequestingMic] = useState(false);
  const recognitionRef = useRef(null);
  const stoppedByHandRef = useRef(false);
  const canSpeak = useMemo(() => speechSynthesisSupported(), []);
  const canDictate = useMemo(() => speechRecognitionSupported(), []);
  const autoReadIndex = useRef(null);

  // One entry per answer, carrying the question it was written for. A session is
  // stored as an alternating list, so the question for an answer is the user
  // message immediately before it.
  const turns = useMemo(() => {
    const out = [];
    let question = null;
    for (const [index, message] of (session?.messages ?? []).entries()) {
      if (message.role === 'user') question = { text: message.content, index };
      else out.push({ answer: message, index, question });
    }
    return out;
  }, [session]);

  const turn = useMemo(() => {
    if (turns.length === 0) return null;
    return turns.find((entry) => entry.index === requestedIndex) ?? turns[turns.length - 1];
  }, [turns, requestedIndex]);

  const position = turn ? turns.findIndex((entry) => entry.index === turn.index) : -1;
  const previous = position > 0 ? turns[position - 1] : null;
  const next = position >= 0 && position < turns.length - 1 ? turns[position + 1] : null;

  const turnHref = useCallback(
    (entry) => `#/chat/answer?session=${encodeURIComponent(sessionParam)}&m=${entry.index}${wantsRead ? '&read=1' : ''}`,
    [sessionParam, wantsRead],
  );

  // Load the session whenever the URL points at a different one. Reloading is
  // deliberate: a follow-up answer is composed by the server first, then this
  // page reads the stored turn, so a reload shows exactly what was saved.
  useEffect(() => {
    if (!sessionParam) {
      setSession(null);
      setError(null);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const data = await api.getSession(sessionParam);
        if (!cancelled) setSession(data.session);
      } catch (err) {
        if (!cancelled) setError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionParam]);

  // A fresh answer is written out a few characters at a time; an answer opened
  // later from the list is shown whole, so the page never re-types history.
  useEffect(() => {
    if (!turn) {
      setReveal(null);
      return;
    }
    const total = String(turn.answer.content ?? '').length;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    setReveal(fresh && !reduced ? { index: turn.index, shown: 0, total } : null);
  }, [turn?.index, fresh]);

  useEffect(() => {
    if (!reveal || reveal.shown >= reveal.total) return undefined;
    const step = Math.max(3, Math.round(reveal.total / 70));
    const timer = window.setTimeout(() => {
      setReveal((current) =>
        current ? { ...current, shown: Math.min(current.total, current.shown + step) } : current,
      );
    }, 16);
    return () => window.clearTimeout(timer);
  }, [reveal]);

  const stopSpeech = useCallback(() => {
    stopSpeaking();
    setSpeakingId(null);
  }, []);

  const speak = useCallback(
    (message) => {
      if (!canSpeak) return;
      const id = message.index;
      stopSpeaking();
      setVoiceNotice(null);
      setSpeakingId(id);
      const started = speakText(message.content, {
        lang: speechLang === 'auto' ? 'auto' : speechLang,
        onEnd: () => setSpeakingId((current) => (current === id ? null : current)),
        onError: () => setSpeakingId(null),
        onVoiceMissing: (voiceLanguage) => {
          setSpeakingId(null);
          if (String(voiceLanguage).startsWith('bn')) setVoiceNotice(NO_BANGLA_VOICE);
          else setVoiceNotice('This browser has no voice installed for this answer, so it cannot be read aloud.');
        },
      });
      if (!started) setSpeakingId(null);
    },
    [canSpeak, speechLang],
  );

  // "Read answers aloud" was chosen on the ask page, so the first answer this
  // page opens speaks itself. Each new answer speaks once, never twice.
  useEffect(() => {
    if (!turn || !wantsRead || !canSpeak) return;
    if (autoReadIndex.current === turn.index) return;
    autoReadIndex.current = turn.index;
    speak({ index: turn.index, content: turn.answer.content });
  }, [turn, wantsRead, canSpeak, speak]);

  useEffect(() => {
    primeSpeechSynthesis();
  }, []);

  // A picture explains the answer faster than a paragraph, so every new answer
  // asks for one. A conversational reply gets none: there is nothing to draw.
  useEffect(() => {
    const content = String(turn?.answer?.content ?? '');
    const kind = turn?.answer?.kind;
    if (!content || kind === 'chat') {
      setPicture(null);
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setPicture({ state: 'loading' });
    api
      .illustrate({
        question: turn.question?.text ?? '',
        answer: content.slice(0, 1600),
        signal: controller.signal,
      })
      .then((data) => {
        if (cancelled) return;
        setPicture(
          data?.illustration
            ? { state: 'ready', illustration: data.illustration }
            : { state: 'none', note: data?.note ?? null },
        );
      })
      .catch(() => {
        if (!cancelled) setPicture({ state: 'none', note: null });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [turn?.index, turn?.answer?.content, turn?.answer?.kind, turn?.question?.text]);

  // A long answer keeps talking after it scrolls past, so Escape stops it from
  // anywhere on the page, as does the dock that floats while it speaks.
  useEffect(() => {
    if (speakingId === null) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') stopSpeech();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [speakingId, stopSpeech]);

  useEffect(
    () => () => {
      recognitionRef.current?.abort?.();
      stopSpeaking();
    },
    [],
  );

  // Each answer starts at the top of the page, whichever way it was reached.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [turn?.index]);

  const askFollowUp = useCallback(
    async (event, spoken) => {
      event?.preventDefault?.();
      const value = String(spoken ?? followUp).trim();
      if (value.length < 2) {
        notify('Type a question first.', 'warning');
        return;
      }
      if (!session) return;
      setAsking(true);
      setDictationNotice(null);
      setLiveFollowUp('');
      try {
        // Streamed, so the follow-up answer appears while it is written.
        await api.askStream(
          {
            question: value,
            mode: turn?.answer?.mode ?? 'simple',
            length: 'standard',
            materialIds: null,
            sessionId: session.id,
          },
          { onDelta: (text) => setLiveFollowUp((current) => current + text) },
        );
        // Read the session back instead of guessing the new index. The stored
        // session on screen can be older than the server's copy, so a guessed
        // index opened the previous answer and the second follow-up looked
        // broken. The newest assistant message is the answer to this question.
        const data = await api.getSession(session.id);
        const updated = data.session;
        setSession(updated);
        const lastAnswer = (updated.messages ?? []).reduce(
          (found, message, index) => (message.role === 'assistant' ? { message, index } : found),
          null,
        );
        setFollowUp('');
        if (!lastAnswer) {
          notify('Your question was saved, but its answer could not be opened. Reload the page.', 'warning');
          return;
        }
        navigate(
          `/chat/answer?session=${encodeURIComponent(session.id)}&m=${lastAnswer.index}${wantsRead ? '&read=1&fresh=1' : '&fresh=1'}`,
        );
      } catch (err) {
        setFollowUp(value);
        setLiveFollowUp('');
        notify(err.message, 'error');
      } finally {
        setAsking(false);
      }
    },
    [followUp, session, turn, wantsRead, notify],
  );

  /**
   * Ask the follow-up by voice.
   *
   * The recognizer writes into the same follow-up box as the keyboard, so a
   * question can be typed, corrected by hand, or spoken and sent in one action —
   * exactly what the ask page does, on the page the answer is being read on.
   */
  const toggleDictation = useCallback(async () => {
    if (listening) {
      stoppedByHandRef.current = true;
      recognitionRef.current?.stop();
      return;
    }
    if (!canDictate) {
      notify('Voice input is not available in this browser. Chrome, Edge and Safari support it.', 'warning');
      return;
    }
    if (requestingMic || asking) return;
    stopSpeech();
    setDictationNotice(null);

    setRequestingMic(true);
    const access = await requestMicrophoneAccess();
    setRequestingMic(false);
    if (!access.ok) {
      setDictationNotice(access.message);
      notify(access.message, 'error');
      return;
    }

    const speechLanguage =
      speechLang === 'auto' ? preferredSpeechLanguage({ draft: followUp, appLanguage: language }) : speechLang;
    let failed = false;
    stoppedByHandRef.current = false;
    const recognition = startDictation({
      language: speechLanguage,
      onInterim: (text) => setFollowUp(text),
      onError: (message) => {
        failed = true;
        setDictationNotice(message);
        notify(message, 'error');
      },
      onEnd: (finalText) => {
        recognitionRef.current = null;
        setListening(false);
        setListeningLanguage(null);
        const text = String(finalText ?? '').trim();
        if (text.length >= 2) askFollowUp(null, text);
        else if (!failed && !stoppedByHandRef.current) {
          setDictationNotice(
            'No speech was heard. Check that a microphone is connected and allowed for this site, then try again.',
          );
        }
      },
    });
    if (recognition) {
      recognitionRef.current = recognition;
      setListening(true);
      setListeningLanguage(speechLanguage);
    }
  }, [listening, canDictate, requestingMic, asking, speechLang, followUp, language, notify, stopSpeech, askFollowUp]);

  if (!sessionParam) {
    return (
      <div className="page">
        <Card>
          <EmptyState
            icon="teacher"
            title="No answer is open"
            description="Ask a question first, then every answer opens here on its own page."
            action={
              <a className="ls-btn ls-btn--primary ls-btn--md" href="#/chat">
                <Icon name="arrowRight" size={17} />
                <span>Ask the AI Teacher</span>
              </a>
            }
          />
        </Card>
      </div>
    );
  }

  if (loading && !session) {
    return (
      <div className="page">
        <Card>
          <p className="ls-loading__label">
            <Spinner size={16} /> Opening your answer…
          </p>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page">
        <ErrorPanel
          error={error}
          title="That answer could not be opened"
          onRetry={() => window.location.reload()}
        />
        <a className="ls-btn ls-btn--secondary ls-btn--md" href="#/chat">
          <Icon name="chevronLeft" size={17} />
          <span>Back to the AI Teacher</span>
        </a>
      </div>
    );
  }

  if (!turn) {
    return (
      <div className="page">
        <Card>
          <EmptyState
            icon="teacher"
            title="This session has no answers yet"
            description="Ask a question and its answer will open here."
            action={
              <a className="ls-btn ls-btn--primary ls-btn--md" href="#/chat">
                <Icon name="arrowRight" size={17} />
                <span>Ask the AI Teacher</span>
              </a>
            }
          />
        </Card>
      </div>
    );
  }

  const message = turn.answer;
  const webSources = message.live?.results ?? [];
  const webCitations = webSources.map((item) => ({
    id: item.id,
    documentName: item.title,
    pageNumber: null,
    snippet: item.snippet ?? '',
    url: item.url,
  }));
  const citations = [...(message.citations ?? []), ...webCitations];
  const visible = reveal && reveal.index === turn.index ? String(message.content ?? '').slice(0, reveal.shown) : message.content;
  const revealing = Boolean(reveal && reveal.index === turn.index && reveal.shown < reveal.total);
  const speaking = speakingId === turn.index;
  const liveRetrieved = message.live?.retrievedAt
    ? new Date(message.live.retrievedAt).toLocaleTimeString()
    : null;
  const questionText = turn.question?.text ?? 'Your question';
  const retrieval = message.retrieval;

  return (
    <div className="page answer">
      <aside className="answer__rail">
        <Card title="In this session" subtitle={`${turns.length} answer${pluralise(turns.length, '', 's')}`}>
          <ol className="answer__turns">
            {turns.map((entry, index) => (
              <li key={entry.index}>
                <a
                  className={`answer__turn${entry.index === turn.index ? ' is-active' : ''}`}
                  href={turnHref(entry)}
                  aria-current={entry.index === turn.index ? 'true' : undefined}
                >
                  <span className="answer__turn-index">{index + 1}</span>
                  <span className="answer__turn-text">
                    {truncate(entry.question?.text ?? 'Answer', 64)}
                  </span>
                </a>
              </li>
            ))}
          </ol>
          <a className="answer__rail-link" href="#/chat">
            <Icon name="plus" size={14} />
            <span>Ask a new question</span>
          </a>
        </Card>
      </aside>

      <section className="answer__main">
        <Card className="answer__card">
          <header className="answer__head">
            <p className="answer__eyebrow">
              <Icon name="teacher" size={14} />
              <span>You asked</span>
            </p>
            <h2 className="answer__question">{questionText}</h2>
            <AnswerMeta message={message} />
          </header>

          <RichText text={visible} citations={citations} onCitation={setSource} className="answer__body" />
          {revealing ? <span className="msg__caret" aria-hidden="true" /> : null}

          {picture?.state === 'loading' ? (
            <figure className="answer__figure answer__figure--waiting" aria-live="polite">
              <span className="answer__figure-shimmer" aria-hidden="true" />
              <figcaption>
                <Spinner size={14} /> Looking for a picture that explains this…
              </figcaption>
            </figure>
          ) : null}

          {picture?.state === 'ready' ? (
            <figure className={`answer__figure answer__figure--${picture.illustration.kind}`}>
              <img
                src={picture.illustration.imageUrl}
                alt={picture.illustration.title || 'Picture for this answer'}
                decoding="async"
              />
              <figcaption>
                <span className="answer__figure-caption">{picture.illustration.caption}</span>
                {picture.illustration.pageUrl ? (
                  <a
                    className="answer__figure-link"
                    href={picture.illustration.pageUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <Icon name="globe" size={13} />
                    <span>Open the original on {picture.illustration.source}</span>
                  </a>
                ) : (
                  <span className="answer__figure-source">
                    <Icon name="sparkles" size={13} />
                    <span>{picture.illustration.source}</span>
                  </span>
                )}
                <span className="answer__figure-credit">{picture.illustration.credit}</span>
              </figcaption>
            </figure>
          ) : null}

          {/* Language, Listen, Speak and Ask stay together in one row. The row
              sits AFTER the answer on purpose: a student reads the answer and
              looks at the picture first, and only then decides what to ask. */}
          <div className="answer__bar" id="answer-follow-up-bar">
            <p className="answer__bar-title">
              <Icon name="send" size={14} />
              <span>Ask about this answer</span>
            </p>
            <div className="answer__bar-voice" role="group" aria-label="Voice">
              <label className="answer__voice-lang">
                <Icon name="globe" size={13} />
                <span>Voice</span>
                <select
                  className="ls-input answer__voice-select"
                  value={speechLang}
                  onChange={(event) => {
                    const next = rememberVoiceLanguage(event.target.value);
                    setSpeechLang(next);
                    setVoiceNotice(null);
                    setDictationNotice(null);
                    stopSpeech();
                  }}
                  disabled={listening}
                  title="The language the answer is read in, and the language you speak in"
                >
                  {VOICE_LANGUAGE_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {canSpeak ? (
                <button
                  type="button"
                  className={`msg__speak answer__speak${speaking ? ' is-active' : ''}`}
                  onClick={() => {
                    if (speaking) {
                      stopSpeech();
                      return;
                    }
                    speak({ index: turn.index, content: message.content });
                  }}
                  aria-pressed={speaking}
                >
                  <Icon name={speaking ? 'stop' : 'speaker'} size={14} />
                  <span>{speaking ? 'Stop' : 'Listen'}</span>
                </button>
              ) : null}
              {canDictate ? (
                <Button
                  variant={listening ? 'danger' : 'secondary'}
                  size="sm"
                  icon={listening ? 'stop' : 'mic'}
                  onClick={toggleDictation}
                  loading={requestingMic}
                  disabled={asking}
                  aria-pressed={listening}
                  title={
                    requestingMic
                      ? 'Waiting for microphone permission'
                      : listening
                        ? 'Stop listening'
                        : 'Ask by voice'
                  }
                >
                  {listening ? 'Stop' : 'Speak'}
                </Button>
              ) : null}
            </div>
            <form className="answer__bar-ask" onSubmit={askFollowUp}>
              <label className="sr-only" htmlFor="answer-follow-up">
                Your follow-up question
              </label>
              <input
                id="answer-follow-up"
                className="ls-input answer__bar-input"
                value={followUp}
                maxLength={config?.limits?.chatQuestionMaxChars ?? 2000}
                placeholder="Ask a follow-up…"
                onChange={(event) => setFollowUp(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    askFollowUp(event);
                  }
                }}
              />
              <Button type="submit" icon="send" loading={asking} disabled={followUp.trim().length < 2}>
                Ask
              </Button>
            </form>
            {listening ? (
              <p className="composer__hint composer__hint--live">
                <Icon name="mic" size={13} /> Listening (
                {(listeningLanguage ?? speechLang) === 'bn-BD'
                  ? 'বাংলা'
                  : (listeningLanguage ?? speechLang) === 'en-US'
                    ? 'English'
                    : 'auto'}
                ) — speak your follow-up. It is sent when you stop.
              </p>
            ) : null}
            {!listening && dictationNotice ? (
              <p className="composer__hint composer__hint--warn">
                <Icon name="alert" size={13} /> {dictationNotice}
              </p>
            ) : null}
            {voiceNotice ? (
              <p className="composer__hint composer__hint--warn">
                <Icon name="alert" size={13} /> {voiceNotice}
                <button
                  type="button"
                  className="composer__hint-action"
                  onClick={() => speak({ index: turn.index, content: message.content })}
                >
                  Try again
                </button>
              </p>
            ) : null}
          </div>

          {message.citations?.length ? (
            <details className="sources" open>
              <summary>
                <Icon name="quote" size={14} />
                {message.citations.length} source{pluralise(message.citations.length, '', 's')} from your material
              </summary>
              <div className="sources__grid">
                {message.citations.map((citation) => (
                  <SourceCard key={citation.id} citation={citation} onInspect={setSource} />
                ))}
              </div>
            </details>
          ) : null}

          {webSources.length ? (
            <details className="sources sources--live">
              <summary>
                <Icon name="globe" size={14} />
                {webSources.length} live web source{pluralise(webSources.length, '', 's')}
                {liveRetrieved ? ` · retrieved ${liveRetrieved}` : ''}
              </summary>
              <ul className="live-list">
                {webSources.map((item) => (
                  <li key={item.id}>
                    <a href={item.url} target="_blank" rel="noreferrer noopener">
                      {item.title}
                    </a>
                    <span>
                      {[item.id, item.source, item.publishedAt ? new Date(item.publishedAt).toLocaleString() : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          <details className="answer__checks">
            <summary>How this answer was checked</summary>
            {message.provenance ? <p className="provenance">{message.provenance}</p> : null}
            {message.warnings?.length ? (
              <ul className="warnings">
                {message.warnings.map((warning, index) => (
                  <li key={index}>
                    <Icon name="alert" size={14} />
                    <span>{typeof warning === 'string' ? warning : warning.message}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {retrieval ? (
              <div className="answer__retrieval">
                <div className="retrieval__grid">
                  <span>
                    <strong>{retrieval.passages?.length ?? 0}</strong> passage(s) used
                  </span>
                  <span>
                    <strong>{retrieval.documentsSearched ?? 0}</strong> indexed passage
                    {pluralise(retrieval.documentsSearched ?? 0, '', 's')} searched
                  </span>
                  <span>
                    <strong>{retrieval.minScore ?? '—'}</strong> confidence threshold
                  </span>
                  {retrieval.truncated ? <span className="retrieval__warn">context was truncated to fit the model</span> : null}
                </div>
                {retrieval.unknownTerms?.length ? (
                  <p className="muted-xs">
                    Words your material never uses: {retrieval.unknownTerms.slice(0, 10).join(', ')}
                  </p>
                ) : null}
                {retrieval.closestPassages?.length ? (
                  <ul className="retrieval__candidates">
                    {retrieval.closestPassages.slice(0, 3).map((candidate) => (
                      <li key={candidate.passageId}>
                        closest match: {candidate.documentName} p.{candidate.pageNumber} (score {candidate.score})
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </details>

          <nav className="answer__nav" aria-label="Answers in this session">
            <div className="answer__nav-group">
              {previous ? (
                <a className="ls-btn ls-btn--secondary ls-btn--sm" href={turnHref(previous)}>
                  <Icon name="chevronLeft" size={15} />
                  <span>Previous answer</span>
                </a>
              ) : null}
              {next ? (
                <a className="ls-btn ls-btn--secondary ls-btn--sm" href={turnHref(next)}>
                  <span>Next answer</span>
                  <Icon name="chevronRight" size={15} />
                </a>
              ) : null}
            </div>
            <span className="answer__position">
              Answer {position + 1} of {turns.length}
            </span>
          </nav>
        </Card>

        {asking && liveFollowUp ? (
          <Card className="answer__draft" title="Writing your follow-up answer">
            <div className="chat__live" aria-live="polite">
              <RichText text={liveFollowUp} citations={[]} />
              <span className="msg__caret" aria-hidden="true" />
            </div>
          </Card>
        ) : null}
      </section>

      <SourceModal citation={source} onClose={() => setSource(null)} />

      {/* The answer can be long: while it is read aloud, Stop travels with the
          reader instead of sitting at the top of the page. */}
      {speaking ? (
        <div className="voice-dock" role="status" aria-live="polite">
          <span className="voice-dock__bars" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="voice-dock__label">Reading this answer aloud</span>
          <button type="button" className="voice-dock__stop" onClick={stopSpeech}>
            <Icon name="stop" size={13} />
            <span>Stop</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
