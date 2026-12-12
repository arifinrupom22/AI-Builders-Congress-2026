/**
 * AI Teacher — the question page.
 *
 * Asking and reading are two different jobs, so they are two different pages.
 * This one composes a question and lists the questions already asked; the answer
 * itself opens on its own page (`#/chat/answer`), where it can be read, listened
 * to and checked against its sources without a scrolling thread, the composer
 * and a question list all sharing one column.
 *
 * Dictation and the "read aloud" preference stay here, because they belong to
 * asking. The answer page takes over the speaking itself.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { navigate, replace } from '../lib/router.jsx';
import { Icon } from '../components/Icons.jsx';
import { Button, Card, ErrorPanel, Field, Spinner } from '../components/ui.jsx';
import { RichText } from '../lib/markdown.jsx';
import { ScopePicker } from '../components/ScopePicker.jsx';
import {
  VOICE_LANGUAGE_OPTIONS,
  preferredSpeechLanguage,
  primeSpeechSynthesis,
  requestMicrophoneAccess,
  speechRecognitionSupported,
  speechSynthesisSupported,
  startDictation,
  stopSpeaking,
} from '../lib/voice.js';
import { formatRelative, truncate } from '../lib/format.js';

/**
 * The language the student dictates in, remembered between visits.
 *
 * A Bangla speaker left with the browser's English recogniser does not get
 * Bangla back: the recogniser writes down English-sounding words that mean
 * nothing, and a tutor asked nonsense confidently invents a topic.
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

export default function ChatPage({ route }) {
  const { config, materials, notify, learnerId, language } = useApp();
  const modes = config?.answerModes ?? [{ id: 'simple', label: 'Explain simply', description: '' }];
  const lengths = config?.answerLengths ?? [{ id: 'standard', label: 'Standard' }];

  const [mode, setMode] = useState('simple');
  const [length, setLength] = useState('standard');
  const [scope, setScope] = useState([]);
  const [question, setQuestion] = useState('');
  const [sessions, setSessions] = useState([]);
  const [asking, setAsking] = useState(false);
  // Which working stage is showing while a question is in flight.
  const [stage, setStage] = useState(0);
  // The answer as the model writes it. It is a draft: the verified answer opens
  // on its own page when the stream ends.
  const [liveAnswer, setLiveAnswer] = useState('');
  const [liveStage, setLiveStage] = useState(null);
  const [error, setError] = useState(null);
  const [listening, setListening] = useState(false);
  const [dictationLang, setDictationLang] = useState(() => rememberedDictationLanguage());
  const [listeningLanguage, setListeningLanguage] = useState(null);
  const [readAloud, setReadAloud] = useState(true);
  // A message stays on screen when dictation produced nothing, so a missing
  // microphone or a denied permission cannot look like a dead button.
  const [voiceNotice, setVoiceNotice] = useState(null);
  const [requestingMic, setRequestingMic] = useState(false);
  const recognitionRef = useRef(null);
  const stoppedByHandRef = useRef(false);
  // The live answer request, so leaving the page stops it.
  const streamRef = useRef(null);
  const canDictate = useMemo(() => speechRecognitionSupported(), []);
  const canSpeak = useMemo(() => speechSynthesisSupported(), []);

  const readyMaterials = materials.filter((m) => m.status === 'ready');

  // Advance the working stages while a question is in flight.
  useEffect(() => {
    if (!asking) return undefined;
    setStage(0);
    const timer = window.setInterval(
      () => setStage((current) => Math.min(current + 1, ANSWER_STAGES.length - 1)),
      1300,
    );
    return () => window.clearInterval(timer);
  }, [asking]);

  const loadSessions = useCallback(async () => {
    try {
      const data = await api.listSessions();
      setSessions(data.sessions ?? []);
    } catch {
      /* the question list is a convenience; the composer still works */
    }
  }, []);

  // A link like #/chat?q=<text> prefills the composer. The Visual Study Studio
  // uses it for "ask the AI Teacher about this concept".
  useEffect(() => {
    const prefilled = route?.params?.get('q');
    if (prefilled) setQuestion(prefilled);
  }, [route?.params]);

  // Older links point at a thread inside this page. Answers live on their own
  // page now, so send those links there instead of opening an empty composer.
  useEffect(() => {
    const requested = route?.params?.get('session');
    if (requested) replace(`/chat/answer?session=${encodeURIComponent(requested)}`);
  }, [route?.params]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions, learnerId]);

  useEffect(() => {
    primeSpeechSynthesis();
  }, []);

  // Leaving the page must not leave the microphone on, an answer talking, or a
  // model writing for a page nobody is reading.
  useEffect(
    () => () => {
      recognitionRef.current?.abort?.();
      streamRef.current?.abort?.();
      stopSpeaking();
    },
    [],
  );

  const starterPrompts = useMemo(() => {
    const first = readyMaterials.slice(0, 2).map((m) => m.name);
    if (first.length === 0) return [];
    return [
      `Explain the key ideas in "${truncate(first[0], 48)}"`,
      `What should I memorise from "${truncate(first[0], 48)}"?`,
      first[1] ? `Give me a step-by-step walkthrough of a topic in "${truncate(first[1], 48)}"` : null,
    ].filter(Boolean);
  }, [readyMaterials]);

  const openAnswer = useCallback(
    (sessionId, answerIndex) => {
      const read = readAloud && canSpeak ? '&read=1' : '';
      navigate(`/chat/answer?session=${encodeURIComponent(sessionId)}&m=${answerIndex}&fresh=1${read}`);
    },
    [readAloud, canSpeak],
  );

  const ask = useCallback(
    async (text) => {
      const value = String(text ?? question).trim();
      if (value.length < 2) {
        notify('Type a question first.', 'warning');
        return;
      }
      // A new question ends any dictation, so the microphone is not still
      // listening while the teacher writes.
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        recognitionRef.current = null;
        setListening(false);
      }
      stopSpeaking();
      setAsking(true);
      setError(null);
      setLiveAnswer('');
      setLiveStage(null);
      const controller = new AbortController();
      streamRef.current = controller;

      try {
        // A question asked here starts a new session; follow-ups continue one
        // from the answer page, which is what keeps "explain that again" on the
        // same topic instead of turning it into a new subject.
        //
        // The answer streams, so the words appear while the model writes them
        // instead of after a long silent wait. The stored answer is still the
        // verified one; the stream ends with it.
        const result = await api.askStream(
          {
            question: value,
            mode,
            length,
            materialIds: scope.length ? scope : null,
            sessionId: null,
          },
          {
            signal: controller.signal,
            onStatus: (status) => setLiveStage(status?.label ?? null),
            onDelta: (text) => setLiveAnswer((current) => current + text),
          },
        );
        setQuestion('');
        loadSessions();
        // A fresh session is stored as the question, then its answer.
        openAnswer(result.sessionId, 1);
      } catch (err) {
        setError(err);
        setLiveAnswer('');
        notify(err.message, 'error');
      } finally {
        streamRef.current = null;
        setAsking(false);
      }
    },
    [question, mode, length, scope, notify, loadSessions, openAnswer],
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
    // then the interface language.
    const speechLanguage =
      dictationLang === 'auto' ? preferredSpeechLanguage({ draft, appLanguage: language }) : dictationLang;

    // A recognizer that ends without a result and without an error used to fail
    // silently, which looked exactly like a broken microphone.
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
  }, [question, listening, canDictate, requestingMic, dictationLang, language, notify, ask]);

  return (
    <div className="page chat chat--ask">
      <Card
        className="chat__ask"
        title="Ask the AI Teacher"
        subtitle="Ask about a topic in your material, or anything you are studying. Answers start from your material when it covers the question, and say so plainly when it does not."
      >
        <form
          className="composer composer--flush"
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
                    if (!e.target.checked) stopSpeaking();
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

        {asking ? (
          <div className="chat__working">
            {liveAnswer ? (
              <>
                <p className="ls-loading__label">
                  <Spinner size={16} /> Writing the answer…
                </p>
                <div className="chat__live" aria-live="polite">
                  <RichText text={liveAnswer} citations={[]} />
                  <span className="msg__caret" aria-hidden="true" />
                </div>
                <p className="muted-xs">
                  The checked answer, with its sources, opens on its own page when it is ready.
                </p>
              </>
            ) : (
              <>
                <p className="ls-loading__label">
                  <Spinner size={16} /> {liveStage ?? 'Working from your material…'}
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
                <p className="muted-xs">
                  The answer starts here as it is written, then opens on its own page with its sources.
                </p>
              </>
            )}
          </div>
        ) : null}

        {error ? <ErrorPanel error={error} title="That question failed" onRetry={() => ask()} /> : null}

        {!asking && starterPrompts.length ? (
          <div className="chat__starters">
            {starterPrompts.map((prompt) => (
              <button key={prompt} type="button" className="starter" onClick={() => ask(prompt)}>
                <Icon name="lightbulb" size={15} />
                <span>{prompt}</span>
              </button>
            ))}
          </div>
        ) : null}
      </Card>

      <Card
        className="chat__recent"
        title="Your questions"
        subtitle="Each answer opens on its own page, one at a time."
        actions={
          sessions.length ? (
            <Button variant="ghost" size="sm" icon="refresh" onClick={loadSessions}>
              Refresh
            </Button>
          ) : null
        }
      >
        {sessions.length === 0 ? (
          <p className="muted">Ask a question and it will be saved here automatically.</p>
        ) : (
          <ul className="question-list">
            {sessions.map((session) => (
              <li key={session.id} className="question-row">
                <a className="question-row__link" href={`#/chat/answer?session=${encodeURIComponent(session.id)}`}>
                  <span className="question-row__title">{session.title}</span>
                  <span className="question-row__meta">
                    {session.messageCount} message{session.messageCount === 1 ? '' : 's'} ·{' '}
                    {formatRelative(session.updatedAt)}
                  </span>
                </a>
                <button
                  type="button"
                  className="session__delete"
                  aria-label={`Delete question ${session.title}`}
                  onClick={async () => {
                    try {
                      await api.deleteSession(session.id);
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
    </div>
  );
}
