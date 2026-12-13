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
import { bilingual } from '../lib/i18n.js';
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
  transcriptSpeechLanguage,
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

const VOICE_NOTICE_BN = new Map([
  ['Transcript ready. Check the text, edit anything the browser misheard, then press Ask.', 'লেখাটি তৈরি। ব্রাউজার ভুল শুনে থাকলে ঠিক করে “জিজ্ঞাসা করুন” চাপুন।'],
  ['Transcript ready but recognized as a different language. Check the text before sending.', 'লেখাটি তৈরি হয়েছে, তবে অন্য ভাষা হিসেবে শনাক্ত হয়েছে। পাঠানোর আগে লেখাটি দেখে নিন।'],
  ['No speech was heard. Check that a microphone is connected and allowed for this site, then try again.', 'কোনো কথা শোনা যায়নি। মাইক্রোফোন লাগানো ও এই সাইটে অনুমোদিত কি না দেখে আবার চেষ্টা করুন।'],
  ['Voice input is not available in this browser.', 'এই browser-এ voice input নেই। প্রশ্নটি লিখুন বা supported browser ব্যবহার করুন।'],
  ['Voice input needs a browser.', 'Voice input ব্যবহার করতে browser প্রয়োজন।'],
  ['Voice input needs a secure page. Open this site over https:// and try again.', 'Voice input-এর জন্য নিরাপদ HTTPS পৃষ্ঠা দরকার। HTTPS-এ খুলে আবার চেষ্টা করুন।'],
  ['Microphone access was blocked. Allow it in the browser and try again.', 'মাইক্রোফোন অনুমতি বন্ধ। browser settings থেকে অনুমতি দিয়ে আবার চেষ্টা করুন।'],
  ['This browser blocked speech recognition. Type the question instead.', 'এই browser speech recognition বন্ধ করেছে। প্রশ্নটি লিখুন।'],
  ['No speech was heard. Tap Speak and try again.', 'কোনো কথা শোনা যায়নি। আবার “বলুন” চাপুন।'],
  ['No microphone was found.', 'মাইক্রোফোন পাওয়া যায়নি।'],
  ['Speech recognition needs a network connection.', 'Speech recognition-এর জন্য network connection প্রয়োজন।'],
  ['This browser does not support speech recognition for the selected language.', 'নির্বাচিত ভাষায় এই browser speech recognition সমর্থন করে না।'],
  ['Voice input failed. Please try again.', 'Voice input কাজ করেনি। আবার চেষ্টা করুন।'],
  ['Voice input could not start. Try again.', 'Voice input শুরু করা যায়নি। আবার চেষ্টা করুন।'],
  ['The microphone is being used by another app. Close it, then press Speak again.', 'অন্য একটি app মাইক্রোফোন ব্যবহার করছে। সেটি বন্ধ করে আবার বলুন।'],
  ['This page is not allowed to use the microphone. Open it over https:// and try again.', 'এই পৃষ্ঠায় মাইক্রোফোন ব্যবহারের অনুমতি নেই। HTTPS-এ খুলে আবার চেষ্টা করুন।'],
  ['The selected microphone cannot be used. Pick another input device and try again.', 'নির্বাচিত মাইক্রোফোন ব্যবহার করা যাচ্ছে না। অন্যটি বেছে আবার চেষ্টা করুন।'],
  ['The microphone could not be opened. Check the site permissions and that a microphone is connected.', 'মাইক্রোফোন চালু হয়নি। সাইটের অনুমতি ও মাইক্রোফোন সংযোগ পরীক্ষা করুন।'],
]);

function voiceNoticeText(message, language) {
  return language === 'bn' ? VOICE_NOTICE_BN.get(message) ?? message : message;
}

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

/** The teaching-mode names in Bangla, keyed by the server's stable ids. */
const MODE_BN = {
  simple: { label: 'সহজভাবে বুঝাও', description: 'সহজ ভাষা ও ছোট বাক্যে, আগের জ্ঞান ধরে নিয়ে নয়।' },
  step_by_step: { label: 'ধাপে ধাপে', description: 'ক্রম অনুযায়ী সংখ্যাযুক্ত ব্যাখ্যা।' },
  exam_prep: { label: 'পরীক্ষার প্রস্তুতি', description: 'কী পরীক্ষায় আসতে পারে এবং কীভাবে উত্তর লিখবেন। এটি অনুশীলন, অফিসিয়াল প্রশ্ন নয়।' },
  key_points: { label: 'মূল পয়েন্ট', description: 'মুখস্থ করার মতো তথ্যের সংক্ষিপ্ত তালিকা।' },
  summary: { label: 'সংক্ষিপ্ত সারাংশ', description: 'বিষয়টির মূল কথা কয়েকটি বাক্যে।' },
};
const LENGTH_BN = { brief: 'সংক্ষিপ্ত', standard: 'সাধারণ', detailed: 'বিস্তারিত' };
const STAGE_BN = [
  'আপনার উপকরণে খোঁজা হচ্ছে',
  'উত্তর সমর্থনকারী অনুচ্ছেদ বাছা হচ্ছে',
  'ব্যাখ্যা লেখা হচ্ছে',
  'প্রতিটি দাবি উৎসের সাথে মিলিয়ে দেখা হচ্ছে',
];

function ModeControls({ modes, lengths, mode, length, onMode, onLength, bn }) {
  return (
    <div className="composer__controls">
      <Field label={bn ? 'শেখানোর ধরন' : 'Teaching mode'}>
        {({ id }) => (
          <select id={id} className="ls-input" value={mode} onChange={(e) => onMode(e.target.value)}>
            {modes.map((option) => (
              <option key={option.id} value={option.id}>
                {bn ? MODE_BN[option.id]?.label ?? option.label : option.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={bn ? 'উত্তরের দৈর্ঘ্য' : 'Answer length'}>
        {({ id }) => (
          <select id={id} className="ls-input" value={length} onChange={(e) => onLength(e.target.value)}>
            {lengths.map((option) => (
              <option key={option.id} value={option.id}>
                {bn ? LENGTH_BN[option.id] ?? option.label : option.label}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
  );
}

function ModeHint({ modes, mode, bn }) {
  const active = modes.find((m) => m.id === mode);
  if (!active) return null;
  return <p className="composer__hint">{bn ? MODE_BN[mode]?.description ?? active.description : active.description}</p>;
}

export default function ChatPage({ route }) {
  const { config, materials, notify, learnerId, language } = useApp();
  const modes = config?.answerModes ?? [{ id: 'simple', label: 'Explain simply', description: '' }];
  const lengths = config?.answerLengths ?? [{ id: 'standard', label: 'Standard' }];

  const [mode, setMode] = useState('simple');
  const [length, setLength] = useState('standard');
  const [scope, setScope] = useState([]);
  // Which source an answer may use, as three explicit choices:
  //   'material_ai' - search the material first, then explain outside it when
  //                   the material has no answer (the default for study),
  //   'material'    - only the documents ticked in the picker (or all when none),
  //   'general'     - general knowledge on purpose, with no file citation.
  // The choice is visible on screen so a general answer is never mistaken for a
  // cited one, and a follow-up keeps the same source.
  const [scopeMode, setScopeMode] = useState('material_ai');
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
  // Reading aloud is opt-in; a student who submits a question should not get
  // unexpected audio from the answer page.
  const [readAloud, setReadAloud] = useState(false);
  // A message stays on screen when dictation produced nothing, so a missing
  // microphone or a denied permission cannot look like a dead button.
  const [voiceNotice, setVoiceNotice] = useState(null);
  // A finished transcript waits here for the student to read, edit and send it.
  // Auto-sending it sent recogniser mistakes straight to the tutor.
  const [transcriptReady, setTranscriptReady] = useState(false);
  const [requestingMic, setRequestingMic] = useState(false);
  const recognitionRef = useRef(null);
  const stoppedByHandRef = useRef(false);
  // The live answer request, so leaving the page stops it.
  const streamRef = useRef(null);
  const canDictate = useMemo(() => speechRecognitionSupported(), []);
  const canSpeak = useMemo(() => speechSynthesisSupported(), []);

  const bn = language === 'bn';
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
    // "Explain this generally" on an answer page opens the composer in the
    // general-knowledge mode with the same question already typed.
    const requestedScope = route?.params?.get('scope');
    if (requestedScope === 'general' || requestedScope === 'material' || requestedScope === 'material_ai') {
      setScopeMode(requestedScope);
    }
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
    if (bn) {
      return [
        `"${truncate(first[0], 48)}" থেকে মূল ধারণাগুলো ব্যাখ্যা করো`,
        `"${truncate(first[0], 48)}" থেকে কী মনে রাখা উচিত?`,
        first[1] ? `"${truncate(first[1], 48)}"-এর একটি বিষয় ধাপে ধাপে বুঝিয়ে দাও` : null,
      ].filter(Boolean);
    }
    return [
      `Explain the key ideas in "${truncate(first[0], 48)}"`,
      `What should I memorise from "${truncate(first[0], 48)}"?`,
      first[1] ? `Give me a step-by-step walkthrough of a topic in "${truncate(first[1], 48)}"` : null,
    ].filter(Boolean);
  }, [readyMaterials, bn]);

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
      setTranscriptReady(false);
      setVoiceNotice(null);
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
        // A selection only narrows the search when the student chose
        // "Selected documents". Choosing all, or choosing selected with nothing
        // ticked, searches every ready document and says so on screen.
        const selectedIds = scope.length ? scope : null;
        // Choosing specific documents always keeps the answer inside those
        // documents: material + AI never mixes general knowledge into a source
        // the student explicitly named.
        const requestScope =
          scopeMode === 'general'
            ? 'general'
            : selectedIds
              ? 'selected'
              : scopeMode === 'material_ai'
                ? 'material_ai'
                : 'all';
        const result = await api.askStream(
          {
            question: value,
            mode,
            length,
            materialIds: requestScope === 'general' ? null : selectedIds,
            scope: requestScope,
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
    [question, mode, length, scope, scopeMode, notify, loadSessions, openAnswer],
  );

  /**
   * Start or stop dictation.
   *
   * The transcript fills the composer as it is heard. The learner reviews and
   * sends it so a recognition mistake cannot silently become a request.
   */
  const toggleDictation = useCallback(async () => {
    const draft = question;
    if (listening) {
      stoppedByHandRef.current = true;
      recognitionRef.current?.stop();
      return;
    }
    if (!canDictate) {
      notify(
        bn
          ? 'এই browser-এ speech recognition নেই। supported browser ব্যবহার করুন অথবা প্রশ্ন লিখুন।'
          : 'This browser does not provide speech recognition. Use a supported browser or type the question.',
        'warning',
      );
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
      const message = voiceNoticeText(access.message, language);
      setVoiceNotice(message);
      notify(message, 'error');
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
        const translated = voiceNoticeText(message, language);
        setVoiceNotice(translated);
        notify(translated, 'error');
      },
      onEnd: (finalText) => {
        recognitionRef.current = null;
        setListening(false);
        setListeningLanguage(null);
        const transcript = String(finalText ?? '').trim();
        if (transcript.length >= 2) {
          // The transcript goes into the box, not straight to the server. A
          // recogniser that misheard one word used to send that mistake as the
          // question; now the student reads it, edits it and presses Ask.
          setQuestion(transcript);
          setTranscriptReady(true);
          const transcriptLanguage = transcriptSpeechLanguage(transcript);
          const heardOtherScript = speechLanguage === 'bn-BD' && transcriptLanguage === 'en-US';
          const heardOtherWay = speechLanguage === 'en-US' && transcriptLanguage === 'bn-BD';
          setVoiceNotice(
            voiceNoticeText(
            heardOtherScript || heardOtherWay
              ? 'Transcript ready, but the browser recognised it in a different language than you chose. Try again with the other voice language, or edit the text and press Ask.'
              : 'Transcript ready. Check the text, edit anything the browser misheard, then press Ask.',
              language,
            ),
          );
        } else {
          // Nothing was heard: put the typed draft back instead of clearing it,
          // and say so rather than leaving the student guessing.
          setQuestion(draft);
          if (!voiceFailed && !stoppedByHandRef.current) {
            setVoiceNotice(
              voiceNoticeText(
                'No speech was heard. Check that a microphone is connected and allowed for this site, then try again.',
                language,
              ),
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
        title={bn ? 'AI শিক্ষককে জিজ্ঞাসা করুন' : 'Ask the AI Teacher'}
        subtitle={
          bn
            ? 'আপনার উপকরণের কোনো বিষয় বা পড়ার যেকোনো প্রশ্ন লিখুন। উপকরণে থাকলে উত্তর সেখান থেকেই আসবে, না থাকলে সেটি স্পষ্ট বলা হবে।'
            : 'Ask about a topic in your material, or anything you are studying. Answers start from your material when it covers the question, and say so plainly when it does not.'
        }
      >
        <form
          className="composer composer--flush"
          onSubmit={(e) => {
            e.preventDefault();
            ask();
          }}
        >
          <ModeControls modes={modes} lengths={lengths} mode={mode} length={length} onMode={setMode} onLength={setLength} bn={bn} />
          <div className="composer__options">
            <ModeHint modes={modes} mode={mode} bn={bn} />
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
                <span>{bn ? 'উত্তর জোরে পড়ে শোনাও' : 'Read answers aloud'}</span>
              </label>
            ) : null}
          </div>
          <div className="composer__switch" role="radiogroup" aria-label={bn ? 'উত্তরের উৎস' : 'Answer source'}>
            <label className="composer__switch">
              <input
                type="radio"
                name="answer-scope"
                checked={scopeMode === 'material_ai'}
                onChange={() => setScopeMode('material_ai')}
              />
              <span>{bn ? 'উপকরণ + AI শিক্ষক' : 'Material + AI teacher'}</span>
            </label>
            <label className="composer__switch">
              <input
                type="radio"
                name="answer-scope"
                checked={scopeMode === 'material'}
                onChange={() => setScopeMode('material')}
              />
              <span>{bn ? 'শুধু উপকরণ থেকে' : 'Material only'}</span>
            </label>
            <label className="composer__switch">
              <input
                type="radio"
                name="answer-scope"
                checked={scopeMode === 'general'}
                onChange={() => setScopeMode('general')}
              />
              <span>{bn ? 'সাধারণ জ্ঞান' : 'General knowledge'}</span>
            </label>
          </div>
          {scopeMode === 'general' ? (
            <p className="composer__hint">
              {bn
                ? 'সাধারণ জ্ঞান মোডে উত্তর আপনার নথি থেকে নয়, AI-এর নিজস্ব জ্ঞান থেকে আসবে—কোনো উদ্ধৃতি থাকবে না।'
                : 'General knowledge answers come from the AI model, not your files, so no citation is shown.'}
            </p>
          ) : (
            <>
              <ScopePicker materials={materials} selected={scope} onChange={setScope} />
              <p className="composer__hint">
                {bn
                  ? scope.length
                    ? `আপনি ${scope.length}টি নথি বেছে নিয়েছেন। উত্তর শুধু এই নথিগুলোর ভিতরেই থাকবে—বাইরের সাধারণ জ্ঞান মেশানো হবে না।`
                    : scopeMode === 'material_ai'
                      ? `প্রথমে আপনার সব ${readyMaterials.length}টি প্রস্তুত উপকরণে খোঁজা হবে। উত্তর না পেলে AI শিক্ষক আলাদা “সাধারণ ব্যাখ্যা” দেবে।`
                      : `আপনার সব ${readyMaterials.length}টি প্রস্তুত উপকরণে খোঁজা হবে। উপকরণে উত্তর না থাকলে অনুমান করা হবে না।`
                  : scope.length
                    ? `You picked ${scope.length} document${scope.length === 1 ? '' : 's'}. The answer stays inside ${scope.length === 1 ? 'it' : 'them'} and does not mix in general knowledge.`
                    : scopeMode === 'material_ai'
                      ? `The question is searched in all ${readyMaterials.length} ready material${readyMaterials.length === 1 ? '' : 's'} first. If they do not cover it, the AI teacher adds a separate general explanation.`
                      : `The question is searched in all ${readyMaterials.length} ready material${readyMaterials.length === 1 ? '' : 's'}. If they do not cover it, nothing is guessed.`}
              </p>
            </>
          )}

          <div className="composer__input">
            {listening ? (
              <p className="composer__hint composer__hint--live">
                <Icon name="mic" size={13} /> Listening (
                {(listeningLanguage ?? dictationLang) === 'bn-BD'
                  ? 'বাংলা'
                  : (listeningLanguage ?? dictationLang) === 'en-US'
                    ? 'English'
                    : 'auto'}
                ) — {bn
                  ? 'বলুন। থামলে লেখা দেখে সম্পাদনা করে “জিজ্ঞাসা করুন” চাপুন।'
                  : 'Speak. When you stop, review the transcript, edit it if needed, then press Ask.'}
              </p>
            ) : null}
            {!listening && voiceNotice ? (
              <div className="composer__hint composer__hint--warn">
                <p>
                  <Icon name="alert" size={13} /> {voiceNotice}
                </p>
                {transcriptReady ? (
                  <div className="row-actions">
                    <Button size="sm" variant="secondary" icon="refresh" onClick={toggleDictation}>
                      {bn ? 'আবার বলুন' : 'Try voice again'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="close"
                      onClick={() => {
                        setTranscriptReady(false);
                        setVoiceNotice(null);
                      }}
                    >
                      {bn ? 'বার্তাটি মুছুন' : 'Clear transcript'}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {!canDictate ? (
              <p className="composer__hint">
                <Icon name="mic" size={13} />{' '}
                {bn
                  ? 'এই browser-এ speech recognition নেই। অন্য supported browser ব্যবহার করুন অথবা প্রশ্ন লিখুন।'
                  : 'This browser has no speech recognition. Try another supported browser or type the question.'}
              </p>
            ) : null}
            <label className="sr-only" htmlFor="chat-question">
              {bn ? 'আপনার প্রশ্ন' : 'Your question'}
            </label>
            <textarea
              id="chat-question"
              className="ls-input ls-input--area"
              rows={3}
              value={question}
              maxLength={config?.limits?.chatQuestionMaxChars ?? 2000}
              placeholder={
                bn
                  ? 'আপনার উপকরণের কোনো বিষয় নিয়ে জিজ্ঞাসা করুন, বা আটকে থাকা প্রশ্ন লিখুন…'
                  : 'Ask about a topic in your material, or paste a question you are stuck on…'
              }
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
                {question.length}/{config?.limits?.chatQuestionMaxChars ?? 2000} · {bn ? 'Ctrl+Enter দিয়ে পাঠান' : 'Ctrl+Enter to send'}
              </span>
              <div className="composer__send">
                {canDictate ? (
                  <div className="composer__voice">
                                        <label className="sr-only" htmlFor="chat-voice-language">
                      {bn ? 'ভয়েস ইনপুটের ভাষা' : 'Voice input language'}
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
                      title={bilingual('Which language you will speak', 'আপনি কোন ভাষায় বলবেন')}
                    >
                      {VOICE_LANGUAGE_OPTIONS.map((option) => (
                        <option key={option.id} value={option.id}>
                          {bn && option.id === 'auto' ? 'স্বয়ংক্রিয় (লেখা/অ্যাপের ভাষা)' : option.label}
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
                          ? bn
                            ? 'মাইক্রোফোনের অনুমতির জন্য অপেক্ষা করা হচ্ছে'
                            : 'Waiting for microphone permission'
                          : listening
                            ? bn
                              ? 'শোনা বন্ধ করুন'
                              : 'Stop listening'
                            : bn
                              ? 'কণ্ঠে প্রশ্ন করুন'
                              : 'Ask by voice'
                      }
                    >
                      {listening ? (bn ? 'থামুন' : 'Stop') : bn ? 'বলুন' : 'Speak'}
                    </Button>
                  </div>
                ) : null}
                <Button type="submit" icon="send" loading={asking} disabled={question.trim().length < 2}>
                  {bn ? 'জিজ্ঞাসা করুন' : 'Ask'}
                </Button>
              </div>
            </div>
            {canDictate ? (
              <p className="muted-xs">
                {bn
                  ? 'স্বয়ংক্রিয় (Auto) আপনার লেখা বা অ্যাপের ভাষা ধরে একটি ভাষা বেছে নেয়; এক রেকর্ডিংয়ে মিশ্র বাংলা-ইংরেজি (Banglish) ভুল শোনা হতে পারে। লেখাটি (transcript) যাচাই করুন। LearnSphere অডিও আপলোড করে না; তবে ব্রাউজারের স্পিচ সেবা নিজের নীতিতে অডিও প্রক্রিয়া করতে পারে।'
                  : 'Auto chooses one recognition language from your draft or app language; mixed Bangla-English/Banglish may be misheard. Review the transcript. LearnSphere does not upload audio, though your browser’s speech service may process it under its own policy.'}
              </p>
            ) : null}
          </div>
        </form>

        {asking ? (
          <div className="chat__working">
            {liveAnswer ? (
              <>
                <p className="ls-loading__label">
                  <Spinner size={16} /> {bn ? 'উত্তর লেখা হচ্ছে…' : 'Writing the answer…'}
                </p>
                <div className="chat__live" aria-live="polite">
                  <RichText text={liveAnswer} citations={[]} />
                  <span className="msg__caret" aria-hidden="true" />
                </div>
                <p className="muted-xs">
                  {bn
                    ? 'যাচাই করা উত্তরটি উৎসসহ আলাদা পাতায় খুলবে, তৈরি হলে।'
                    : 'The checked answer, with its sources, opens on its own page when it is ready.'}
                </p>
              </>
            ) : (
              <>
                <p className="ls-loading__label">
                  <Spinner size={16} /> {liveStage ?? (bn ? 'আপনার উপকরণ থেকে কাজ হচ্ছে…' : 'Working from your material…')}
                </p>
                <ol className="chat__stages">
                  {(bn ? STAGE_BN : ANSWER_STAGES).map((label, index) => (
                    <li
                      key={label}
                      className={`chat__stage${index < stage ? ' is-done' : index === stage ? ' is-active' : ''}`}
                    >
                      {label}
                    </li>
                  ))}
                </ol>
                <p className="muted-xs">
                  {bilingual(
                    'The answer starts here as it is written, then opens on its own page with its sources.',
                    'উত্তরটি লেখার সঙ্গে সঙ্গে এখানে শুরু হয়, তারপর উৎসসহ নিজের পাতায় খোলে।',
                  )}
                </p>
              </>
            )}
          </div>
        ) : null}

        {error ? (
          <ErrorPanel
            error={error}
            title={bn ? 'প্রশ্নটির উত্তর দেওয়া যায়নি' : 'That question failed'}
            onRetry={() => ask()}
          />
        ) : null}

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
        title={bn ? 'আপনার প্রশ্ন' : 'Your questions'}
        subtitle={bn ? 'প্রতিটি উত্তর আলাদা পাতায় খোলে, একবারে একটি।' : 'Each answer opens on its own page, one at a time.'}
        actions={
          sessions.length ? (
            <Button variant="ghost" size="sm" icon="refresh" onClick={loadSessions}>
              {bn ? 'রিফ্রেশ' : 'Refresh'}
            </Button>
          ) : null
        }
      >
        {sessions.length === 0 ? (
          <p className="muted">
            {bn ? 'প্রশ্ন করুন, এটি এখানে নিজে থেকেই সেভ হবে।' : 'Ask a question and it will be saved here automatically.'}
          </p>
        ) : (
          <ul className="question-list">
            {sessions.map((session) => (
              <li key={session.id} className="question-row">
                <a className="question-row__link" href={`#/chat/answer?session=${encodeURIComponent(session.id)}`}>
                  <span className="question-row__title">{session.title}</span>
                  <span className="question-row__meta">
                    {session.messageCount} {bn ? 'বার্তা' : `message${session.messageCount === 1 ? '' : 's'}`} ·{' '}
                    {formatRelative(session.updatedAt)}
                  </span>
                </a>
                <button
                  type="button"
                  className="session__delete"
                  aria-label={bn ? `প্রশ্নটি মুছুন: ${session.title}` : `Delete question ${session.title}`}
                  onClick={async () => {
                    try {
                      await api.deleteSession(session.id);
                      await loadSessions();
                      notify(bilingual('Session deleted', 'প্রশ্নটি মুছে ফেলা হয়েছে'), 'success');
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
