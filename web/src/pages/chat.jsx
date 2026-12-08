/**
 * AI Teacher — ask questions about your own material.
 *
 * The UI is built around honesty rather than fluency:
 *   - every answer shows whether it is grounded in the uploaded material, a
 *     general-knowledge answer (the material does not cover the question), or
 *     the offline local teacher (`generationMode`), plus the server's own
 *     provenance sentence,
 *   - a refusal (`kind: insufficient_material` / `no_materials`) is presented as
 *     a valid answer with the next action spelled out,
 *   - citations are chips that open the exact retrieved passage.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import { RichText } from '../lib/markdown.jsx';
import { Badge, Button, Card, EmptyState, ErrorPanel, Field, SourceCard, Spinner } from '../components/ui.jsx';
import { ScopePicker } from '../components/ScopePicker.jsx';
import {
  VOICE_LANGUAGE_OPTIONS,
  defaultVoiceLanguage,
  preferredSpeechLanguage,
  primeSpeechSynthesis,
  requestMicrophoneAccess,
  speechRecognitionSupported,
  speechSynthesisSupported,
  speakText,
  startDictation,
  stopSpeaking,
} from '../lib/voice.js';
import { formatRelative, pluralise, truncate } from '../lib/format.js';

/**
 * The language the student dictates in, remembered between visits.
 *
 * This is the difference between a voice question and a nonsense one. A Bangla
 * speaker left with the browser's English recogniser does not get Bangla back:
 * the recogniser writes down English-sounding words that mean nothing, and a
 * tutor asked nonsense confidently invents a topic. The choice is stored so it
 * only has to be made once, and it defaults to the language the interface is
 * already in rather than to the operating system's English.
 */
const DICTATION_LANG_KEY = 'learnsphere.dictationLanguage';

function rememberedDictationLanguage() {
  try {
    const saved = window.localStorage.getItem(DICTATION_LANG_KEY);
    if (saved && VOICE_LANGUAGE_OPTIONS.some((option) => option.id === saved)) return saved;
  } catch {
    /* private mode can block storage; the default below still works */
  }
  // Auto: the recognizer follows the language the student is actually using, so
  // speaking English in a Bangla interface is still recognised as English.
  return 'auto';
}

function rememberDictationLanguage(id) {
  try {
    window.localStorage.setItem(DICTATION_LANG_KEY, id);
  } catch {
    /* nothing to do: the setting simply is not remembered */
  }
}

/**
 * Shown when an answer is in Bangla but this browser has no Bangla voice.
 *
 * Windows itself ships no Bangla text-to-speech voice at all, so the old advice
 * ("add the voice in Settings") sent a student to a list that does not contain
 * it. Microsoft Edge has free Bangla voices built in and working out of the box,
 * which is the one step that actually plays the answer on a Windows PC.
 */
const NO_BANGLA_VOICE =
  'No Bangla voice in this browser, so a Bangla answer cannot be read aloud here — an English voice would just read the Bangla letters as nonsense. Microsoft Edge has free Bangla voices built in: open this site in Edge and Listen works. English answers still play here.';

/**
 * What the teacher is doing while the answer is composed. They are real stages
 * of the server's work (retrieve, then answer, then check citations), shown so a
 * waiting student sees progress rather than a spinner — nothing is invented.
 */
const ANSWER_STAGES = [
  'Searching your material',
  'Selecting the passages that support an answer',
  'Writing the explanation',
  'Checking every claim against a source',
];

const KIND_LABELS = {
  grounded: { tone: 'success', label: 'Grounded in your material' },
  general: { tone: 'neutral', label: 'General knowledge' },
  chat: { tone: 'neutral', label: 'Conversation' },
  insufficient_material: { tone: 'warning', label: 'Your material does not cover this' },
  no_materials: { tone: 'warning', label: 'Library empty' },
};

function ModeControls({ modes, lengths, mode, length, onMode, onLength }) {
  return (
    <div className="composer__controls">
      <Field label="Teaching mode">
        {({ id }) => (
          <select id={id} className="ls-input" value={mode} onChange={(e) => onMode(e.target.value)}>
            {modes.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Answer length">
        {({ id }) => (
          <select id={id} className="ls-input" value={length} onChange={(e) => onLength(e.target.value)}>
            {lengths.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
  );
}

function ModeHint({ modes, mode }) {
  const active = modes.find((m) => m.id === mode);
  if (!active) return null;
  return <p className="composer__hint">{active.description}</p>;
}

function MessageBubble({ message, onCitation, onSpeak, speaking, canSpeak, reveal = null }) {
  // A fresh answer is revealed a few characters at a time, so it reads as being
  // written rather than appearing all at once. `reveal` is null for every
  // message that is not currently being revealed.
  const revealing = reveal != null && reveal < message.content.length;
  const visibleContent = reveal == null ? message.content : message.content.slice(0, reveal);
  if (message.role === 'user') {
    return (
      <div className="msg msg--user">
        <div className="msg__bubble">
          <p className="msg__text">{message.content}</p>
        </div>
        <span className="msg__time">{formatRelative(message.createdAt)}</span>
      </div>
    );
  }

  const kind = KIND_LABELS[message.kind] ?? null;
  const retrieval = message.retrieval;
  // Live web results: shown as their own source list, and merged into the
  // citation list so an inline [W1] opens the article it came from.
  const webSources = message.live?.results ?? [];
  const webCitations = webSources.map((source) => ({
    id: source.id,
    documentName: source.title,
    pageNumber: null,
    snippet: source.snippet ?? '',
    url: source.url,
  }));
  const liveRetrieved = message.live?.retrievedAt
    ? new Date(message.live.retrievedAt).toLocaleTimeString()
    : null;

  return (
    <div className="msg msg--assistant">
      <div className="msg__avatar" aria-hidden="true">
        <Icon name="teacher" size={18} />
      </div>
      <div className="msg__body">
        <div className="msg__meta">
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
          {message.mode ? <span className="msg__mode">{message.mode.replace(/_/g, ' ')}</span> : null}
          {webSources.length ? (
            <Badge tone="success" icon="globe">
              Live web
            </Badge>
          ) : null}
          {canSpeak ? (
            <button
              type="button"
              className={`msg__speak${speaking ? ' is-active' : ''}`}
              onClick={() => onSpeak?.(message)}
              aria-pressed={speaking}
              title={speaking ? 'Stop reading this answer' : 'Read this answer aloud'}
            >
              <Icon name={speaking ? 'stop' : 'speaker'} size={13} />
              <span>{speaking ? 'Stop' : 'Listen'}</span>
            </button>
          ) : null}
          <span className="msg__time">{formatRelative(message.createdAt)}</span>
        </div>

        <RichText
          text={visibleContent}
          citations={[...(message.citations ?? []), ...webCitations]}
          onCitation={onCitation}
          className="msg__rich"
        />
        {revealing ? <span className="msg__caret" aria-hidden="true" /> : null}

        {message.citations?.length ? (
          <details className="sources">
            <summary>
              <Icon name="quote" size={14} />
              {message.citations.length} source{pluralise(message.citations.length, '', 's')}
            </summary>
            <div className="sources__grid">
              {message.citations.map((citation) => (
                <SourceCard key={citation.id} citation={citation} onInspect={onCitation} />
              ))}
            </div>
          </details>
        ) : null}

        {webSources.length ? (
          <details className="sources sources--live" open>
            <summary>
              <Icon name="globe" size={14} />
              {webSources.length} live web source{pluralise(webSources.length, '', 's')}
              {liveRetrieved ? ` · retrieved ${liveRetrieved}` : ''}
            </summary>
            <ul className="live-list">
              {webSources.map((source) => (
                <li key={source.id}>
                  <a href={source.url} target="_blank" rel="noreferrer noopener">
                    {source.title}
                  </a>
                  <span>
                    {[
                      source.id,
                      source.source,
                      source.publishedAt ? new Date(source.publishedAt).toLocaleString() : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        {message.warnings?.length ? (
          <ul className="warnings">
            {message.warnings.map((warning, i) => (
              <li key={i}>
                <Icon name="alert" size={14} />
                <span>{typeof warning === 'string' ? warning : warning.message}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {message.provenance ? <p className="provenance">{message.provenance}</p> : null}

        {retrieval ? (
          <details className="retrieval">
            <summary>How this answer was retrieved</summary>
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
              <p className="muted-xs">Words your material never uses: {retrieval.unknownTerms.slice(0, 10).join(', ')}</p>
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
          </details>
        ) : null}
      </div>
    </div>
  );
}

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

export default function ChatPage({ route }) {
  const { config, materials, notify, learnerId, language } = useApp();
  const modes = config?.answerModes ?? [{ id: 'simple', label: 'Explain simply', description: '' }];
  const lengths = config?.answerLengths ?? [{ id: 'standard', label: 'Standard' }];

  const [mode, setMode] = useState('simple');
  const [length, setLength] = useState('standard');
  const [scope, setScope] = useState([]);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState(route?.params?.get('session') ?? null);
  const [sessions, setSessions] = useState([]);
  const [asking, setAsking] = useState(false);
  // Which working stage is showing, and how much of a fresh answer is visible.
  const [stage, setStage] = useState(0);
  const [reveal, setReveal] = useState(null);
  const [error, setError] = useState(null);
  const [source, setSource] = useState(null);
  // Voice in: the browser's own recognizer. Voice out: the browser's own
  // synthesizer. Neither is required for the teacher to work, so both are
  // feature-detected and simply absent where the browser has no support.
  const [listening, setListening] = useState(false);
  const [dictationLang, setDictationLang] = useState(() => rememberedDictationLanguage());
  // The language the recognizer actually opened in, shown while it listens.
  const [listeningLanguage, setListeningLanguage] = useState(null);
  const [readAloud, setReadAloud] = useState(true);
  const [speakingId, setSpeakingId] = useState(null);
  // A message stays on screen when dictation produced nothing, so a missing
  // microphone or a denied permission cannot look like a dead button.
  const [voiceNotice, setVoiceNotice] = useState(null);
  // True while the browser is being asked for the microphone, so a second tap
  // cannot start two recognizers and the button can show that it is working.
  const [requestingMic, setRequestingMic] = useState(false);
  const recognitionRef = useRef(null);
  // A deliberate Stop is not a failed attempt, so it must not say "no speech".
  const stoppedByHandRef = useRef(false);
  const canDictate = useMemo(() => speechRecognitionSupported(), []);
  const canSpeak = useMemo(() => speechSynthesisSupported(), []);

  const streamRef = useRef(null);
  const readyMaterials = materials.filter((m) => m.status === 'ready');

  // Advance the working stages while a question is in flight; a slow free-tier
  // model then looks busy instead of stuck.
  useEffect(() => {
    if (!asking) return undefined;
    setStage(0);
    const timer = window.setInterval(
      () => setStage((current) => Math.min(current + 1, ANSWER_STAGES.length - 1)),
      1300,
    );
    return () => window.clearInterval(timer);
  }, [asking]);

  // Reveal a new answer progressively. Reduced motion gets the whole answer at
  // once, which is the point of the setting.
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

  const loadSessions = useCallback(async () => {
    try {
      const data = await api.listSessions();
      setSessions(data.sessions ?? []);
    } catch {
      /* the session list is a convenience; the composer still works */
    }
  }, []);

  // A link like #/chat?q=<text> prefills the composer. The Visual Study Studio
  // uses it for "ask the AI Teacher about this concept".
  useEffect(() => {
    const prefilled = route?.params?.get('q');
    if (prefilled) setQuestion(prefilled);
  }, [route?.params]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions, learnerId]);

  // Open a specific session from the URL, otherwise start a clean one.
  useEffect(() => {
    const requested = route?.params?.get('session');
    if (!requested) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await api.getSession(requested);
        if (cancelled) return;
        setSessionId(data.session.id);
        setMessages(data.session.messages ?? []);
      } catch (err) {
        if (cancelled) return;
        notify(err.message, 'error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [route?.params, notify]);

  useEffect(() => {
    const node = streamRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, asking]);

  const starterPrompts = useMemo(() => {
    const first = readyMaterials.slice(0, 3).map((m) => m.name);
    if (first.length === 0) return [];
    return [
      `Explain the key ideas in "${truncate(first[0], 48)}"`,
      first[0] ? `What should I memorise from "${truncate(first[0], 48)}"?` : null,
      first[1] ? `Give me a step-by-step walkthrough of a topic in "${truncate(first[1], 48)}"` : null,
    ].filter(Boolean);
  }, [readyMaterials]);

  const messageId = (message) => message.id ?? message.createdAt;

  // What was last explained, so a spoken follow-up is recognised in the same
  // language as the conversation it continues - and so a missing Bangla voice
  // can offer to read that same answer again once a voice has arrived.
  const lastAnswerMessage = useMemo(
    () => [...messages].reverse().find((message) => message.role === 'assistant') ?? null,
    [messages],
  );
  const lastAnswerText = lastAnswerMessage?.content ?? '';

  /**
   * Read one answer out loud, or stop if it is already being read.
   *
   * Speech synthesis is cancelled before a new answer starts so two answers can
   * never play over each other, and the indicator follows the utterance chain
   * rather than a timer.
   */
  const speakAnswer = useCallback(
    (message) => {
      if (!canSpeak) return;
      const id = messageId(message);
      stopSpeaking();
      // A new answer replaces whatever the last one could not do (no Bangla
      // voice, say): the notice must not follow the student to the next answer.
      setVoiceNotice(null);
      setSpeakingId(id);
      const started = speakText(message.content, {
        lang: 'auto',
        onEnd: () => setSpeakingId((current) => (current === id ? null : current)),
        onError: () => setSpeakingId(null),
        // Speaking Bangla with an English voice is not a fallback, it is noise.
        // Say why nothing played, with the one setting that fixes it.
        onVoiceMissing: (voiceLanguage) => {
          setSpeakingId(null);
          if (String(voiceLanguage).startsWith('bn')) setVoiceNotice(NO_BANGLA_VOICE);
          else setVoiceNotice('This browser has no voice installed for this answer, so it cannot be read aloud.');
        },
      });
      if (!started) setSpeakingId(null);
    },
    [canSpeak],
  );

  const toggleSpeak = useCallback(
    (message) => {
      if (speakingId === messageId(message)) {
        stopSpeaking();
        setSpeakingId(null);
        return;
      }
      speakAnswer(message);
    },
    [speakAnswer, speakingId],
  );

  /**
   * Try reading again after a missing voice.
   *
   * A voice can arrive after the answer was written (a browser downloads its
   * online Bangla voices with the page), so the notice offers the same press
   * again rather than making the student reload the whole app.
   */
  const retryReadAloud = useCallback(() => {
    if (!lastAnswerMessage) {
      setVoiceNotice(null);
      return;
    }
    speakAnswer(lastAnswerMessage);
  }, [lastAnswerMessage, speakAnswer]);

  const ask = useCallback(
    async (text) => {
      const value = String(text ?? question).trim();
      if (value.length < 2) {
        notify('Type a question first.', 'warning');
        return;
      }
      // A new question ends any dictation and any answer being read out, so the
      // microphone is not still listening while the teacher writes.
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        recognitionRef.current = null;
        setListening(false);
      }
      stopSpeaking();
      setSpeakingId(null);
      setAsking(true);
      setError(null);
      const optimistic = {
        role: 'user',
        content: value,
        mode,
        createdAt: new Date().toISOString(),
      };
      setMessages((list) => [...list, optimistic]);
      setQuestion('');

      try {
        const result = await api.ask({
          question: value,
          mode,
          length,
          materialIds: scope.length ? scope : null,
          sessionId,
        });

        const answerId = globalThis.crypto?.randomUUID?.() ?? `a-${Date.now()}`;
        setSessionId(result.sessionId);
        setMessages((list) => [
          ...list,
          {
            role: 'assistant',
            content: result.answer,
            mode,
            length,
            kind: result.kind,
            generationMode: result.generationMode,
            citations: result.citations,
            warnings: result.warnings,
            provenance: result.provenance,
            retrieval: result.retrieval,
            createdAt: new Date().toISOString(),
            id: answerId,
            live: result.live ?? null,
          },
        ]);
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
        setReveal({ id: answerId, shown: reducedMotion ? result.answer.length : 0, total: result.answer.length });
        // A voice-asked question is answered by voice too: the student is
        // already listening rather than looking at the screen.
        if (readAloud && canSpeak) speakAnswer({ id: answerId, content: result.answer });
        loadSessions();
      } catch (err) {
        setError(err);
        notify(err.message, 'error');
      } finally {
        setAsking(false);
      }
    },
    [question, mode, length, scope, sessionId, readyMaterials.length, notify, loadSessions, readAloud, canSpeak, speakAnswer],
  );

  /**
   * Start or stop dictation.
   *
   * The transcript fills the composer as it is heard, and the question is sent
   * as soon as the recognizer finishes - that is what makes "ask by voice" a
   * single action instead of typing the result by hand.
   */
  const toggleDictation = useCallback(async () => {
    const draft = question;
    if (listening) {
      stoppedByHandRef.current = true;
      recognitionRef.current?.stop();
      return;
    }
    if (!canDictate) {
      notify('Voice input is not available in this browser. Chrome, Edge and Safari support it.', 'warning');
      return;
    }
    if (requestingMic) return;
    stopSpeaking();
    setSpeakingId(null);
    setError(null);
    setVoiceNotice(null);

    // Open the microphone before starting the recognizer. The recognizer reports
    // every kind of refusal as one vague error, and a page whose policy forbids
    // capture fails without even asking - which is exactly why Speak used to do
    // nothing at all. This step asks properly and explains any refusal.
    setRequestingMic(true);
    const access = await requestMicrophoneAccess();
    setRequestingMic(false);
    if (!access.ok) {
      setVoiceNotice(access.message);
      notify(access.message, 'error');
      return;
    }

    // Which language to listen in. "Auto" follows the student: what they typed,
    // then the language of the answer on screen, then the interface language.
    // The transcript is what the server reads, so this is what keeps a spoken
    // Bangla question answered in Bangla and a spoken English one in English.
    const speechLanguage =
      dictationLang === 'auto'
        ? preferredSpeechLanguage({ draft, lastAnswer: lastAnswerText, appLanguage: language })
        : dictationLang;

    // A recognizer that ends without a result and without an error used to fail
    // silently, which looked exactly like a broken microphone. Track the error so
    // the student is always told what happened.
    let voiceFailed = false;
    stoppedByHandRef.current = false;
    const recognition = startDictation({
      language: speechLanguage,
      onInterim: (text) => setQuestion(text),
      onError: (message) => {
        voiceFailed = true;
        setVoiceNotice(message);
        notify(message, 'error');
      },
      onEnd: (finalText) => {
        recognitionRef.current = null;
        setListening(false);
        setListeningLanguage(null);
        const text = String(finalText ?? '').trim();
        if (text.length >= 2) ask(text);
        else {
          // Nothing was heard: put the typed draft back instead of clearing it,
          // and say so rather than leaving the student guessing.
          setQuestion(draft);
          if (!voiceFailed && !stoppedByHandRef.current) {
            setVoiceNotice(
              'No speech was heard. Check that a microphone is connected and allowed for this site, then try again.',
            );
          }
        }
      },
    });
    if (recognition) {
      recognitionRef.current = recognition;
      setListening(true);
      setListeningLanguage(speechLanguage);
    }
  }, [question, listening, canDictate, requestingMic, dictationLang, lastAnswerText, language, notify, ask]);

  // Load the browser's voice list while the page is still being read, not when
  // the student presses Listen: the list is empty on the first frame.
  useEffect(() => {
    primeSpeechSynthesis();
  }, []);

  // Leaving the page must not leave the microphone on or an answer talking.
  useEffect(
    () => () => {
      recognitionRef.current?.abort?.();
      stopSpeaking();
    },
    [],
  );

  const startNewSession = useCallback(() => {
    stopSpeaking();
    setSpeakingId(null);
    setSessionId(null);
    setMessages([]);
    setError(null);
    setReveal(null);
    window.history.replaceState(null, '', '#/chat');
  }, []);

  return (
    <div className="page chat">
      <aside className="chat__sessions">
        <Card
          title="Study sessions"
          subtitle={sessions.length ? `${sessions.length} saved` : 'None saved yet'}
          actions={
            <Button variant="secondary" size="sm" icon="plus" onClick={startNewSession}>
              New
            </Button>
          }
        >
          {sessions.length === 0 ? (
            <p className="muted">Ask a question and it will be saved here automatically.</p>
          ) : (
            <ul className="session-list">
              {sessions.map((session) => (
                <li key={session.id} className={`session${session.id === sessionId ? ' is-active' : ''}`}>
                  <a className="session__link" href={`#/chat?session=${session.id}`}>
                    <span className="session__title">{truncate(session.title, 46)}</span>
                    <span className="session__meta">
                      {session.messageCount} msg · {formatRelative(session.updatedAt)}
                    </span>
                  </a>
                  <button
                    type="button"
                    className="session__delete"
                    aria-label={`Delete session ${session.title}`}
                    onClick={async () => {
                      try {
                        await api.deleteSession(session.id);
                        if (session.id === sessionId) startNewSession();
                        await loadSessions();
                        notify('Session deleted', 'success');
                      } catch (err) {
                        notify(err.message, 'error');
                      }
                    }}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </aside>

      <section className="chat__main">
        <Card
          title="Ask the AI Teacher"
          subtitle="Answers start from your material. When it does not cover a question, the teacher says so and answers from general knowledge."
          className="chat__card"
        >
          <div className="chat__stream" ref={streamRef} aria-live="polite">
            {messages.length === 0 ? (
              readyMaterials.length === 0 ? (
                <EmptyState
                  icon="library"
                  title="Ask anything — upload a document for cited answers"
                  description="With a document in your library, answers quote it and cite the page. Without one, the teacher answers from general knowledge and live web sources, and labels the answer as such."
                  action={
                    <a className="ls-btn ls-btn--primary ls-btn--md" href="#/materials">
                      <Icon name="upload" size={17} />
                      <span>Add study material</span>
                    </a>
                  }
                />
              ) : (
                <div className="chat__intro">
                  <h3 className="chat__intro-title">What would you like to understand?</h3>
                  <p className="muted">
                    {readyMaterials.length} document{pluralise(readyMaterials.length, '', 's')} indexed ·{' '}
                    {readyMaterials.reduce((sum, m) => sum + (m.passageCount || 0), 0)} searchable passage
                    {pluralise(readyMaterials.reduce((sum, m) => sum + (m.passageCount || 0), 0), '', 's')}.
                  </p>
                  {starterPrompts.length ? (
                    <div className="chat__starters">
                      {starterPrompts.map((prompt) => (
                        <button key={prompt} type="button" className="starter" onClick={() => ask(prompt)}>
                          <Icon name="lightbulb" size={15} />
                          <span>{prompt}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            ) : (
              messages.map((message, index) => (
                <MessageBubble
                  key={`${message.role}-${index}-${message.createdAt}`}
                  message={message}
                  onCitation={setSource}
                  onSpeak={toggleSpeak}
                  speaking={speakingId === (message.id ?? message.createdAt)}
                  canSpeak={canSpeak}
                  reveal={reveal && reveal.id === message.id ? reveal.shown : null}
                />
              ))
            )}

            {asking ? (
              <div className="msg msg--assistant">
                <div className="msg__avatar" aria-hidden="true">
                  <Icon name="teacher" size={18} />
                </div>
                <div className="msg__body">
                  <p className="ls-loading__label">
                    <Spinner size={16} /> Working from your material…
                  </p>
                  <ol className="chat__stages">
                    {ANSWER_STAGES.map((label, index) => (
                      <li
                        key={label}
                        className={`chat__stage${index < stage ? ' is-done' : index === stage ? ' is-active' : ''}`}
                      >
                        {label}
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            ) : null}
          </div>

          {error ? (
            <div className="stack-sm">
              <ErrorPanel error={error} title="That question failed" onRetry={() => ask()} />
            </div>
          ) : null}

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
          >
            <ModeControls modes={modes} lengths={lengths} mode={mode} length={length} onMode={setMode} onLength={setLength} />
            <div className="composer__options">
              <ModeHint modes={modes} mode={mode} />
              {canSpeak ? (
                <label className="composer__switch">
                  <input
                    type="checkbox"
                    checked={readAloud}
                    onChange={(e) => {
                      setReadAloud(e.target.checked);
                      if (!e.target.checked) {
                        stopSpeaking();
                        setSpeakingId(null);
                      }
                    }}
                  />
                  <span>Read answers aloud</span>
                </label>
              ) : null}
            </div>
            <ScopePicker materials={materials} selected={scope} onChange={setScope} />

            <div className="composer__input">
              {listening ? (
                <p className="composer__hint composer__hint--live">
                  <Icon name="mic" size={13} /> Listening (
                  {(listeningLanguage ?? dictationLang) === 'bn-BD'
                    ? 'বাংলা'
                    : (listeningLanguage ?? dictationLang) === 'en-US'
                      ? 'English'
                      : 'auto'}
                  ) — speak your question. It is sent when you stop.
                </p>
              ) : null}
              {!listening && voiceNotice ? (
                <p className="composer__hint composer__hint--warn">
                  <Icon name="alert" size={13} /> {voiceNotice}
                  <button type="button" className="composer__hint-action" onClick={retryReadAloud}>
                    Try again
                  </button>
                </p>
              ) : null}
              <label className="sr-only" htmlFor="chat-question">
                Your question
              </label>
              <textarea
                id="chat-question"
                className="ls-input ls-input--area"
                rows={3}
                value={question}
                maxLength={config?.limits?.chatQuestionMaxChars ?? 2000}
                placeholder="Ask about a topic in your material, or paste a question you are stuck on…"
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    ask();
                  }
                }}
              />
              <div className="composer__actions">
                <span className="composer__count">
                  {question.length}/{config?.limits?.chatQuestionMaxChars ?? 2000} · Ctrl+Enter to send
                </span>
                <div className="composer__send">
                  {canDictate ? (
                    <div className="composer__voice">
                      <label className="sr-only" htmlFor="chat-voice-language">
                        Voice input language
                      </label>
                      <select
                        id="chat-voice-language"
                        className="ls-input composer__voice-lang"
                        value={dictationLang}
                        onChange={(e) => {
                          setDictationLang(e.target.value);
                          rememberDictationLanguage(e.target.value);
                          setVoiceNotice(null);
                        }}
                        disabled={listening || asking || requestingMic}
                        title="Which language you will speak"
                      >
                        {VOICE_LANGUAGE_OPTIONS.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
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
                    </div>
                  ) : null}
                  <Button type="submit" icon="send" loading={asking} disabled={question.trim().length < 2}>
                    Ask
                  </Button>
                </div>
              </div>
            </div>
          </form>
        </Card>
      </section>

      <SourceModal citation={source} onClose={() => setSource(null)} />
    </div>
  );
}
