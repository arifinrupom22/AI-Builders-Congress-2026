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
import { navigate } from '../lib/router.jsx';
import { Icon } from '../components/Icons.jsx';
import { Button, Card, ErrorPanel, Field, Spinner } from '../components/ui.jsx';
import { ScopePicker } from '../components/ScopePicker.jsx';
import { ChatThread } from '../components/ChatThread.jsx';
import {
  VOICE_LANGUAGE_OPTIONS,
  preferredSpeechLanguage,
  primeSpeechSynthesis,
  rememberAutoSend,
  rememberVoiceLanguage,
  rememberedAutoSend,
  rememberedVoiceLanguage,
  dictationSupported,
  requestMicrophoneAccess,
  speakText,
  speechSynthesisSupported,
  startDictation,
  stopSpeaking,
} from '../lib/voice.js';
import { formatRelative, truncate } from '../lib/format.js';
import { downloadChatPdf } from '../lib/chatPdf.js';

const VOICE_NOTICE_BN = new Map([
  ['No speech was heard in time. Tap Speak and try again, or type the question.', 'সময়ের মধ্যে কোনো কথা শোনা যায়নি। আবার “বলুন” চাপুন, অথবা প্রশ্নটি লিখুন।'],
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
  ['The recording is too long. Keep the question under about one minute and try again.', 'রেকর্ডিং অনেক বড় হয়ে গেছে। প্রশ্নটি এক মিনিটের মধ্যে বলে আবার চেষ্টা করুন।'],
  ['No speech was recorded. Press Speak and try again, or type the question.', 'রেকর্ডিংয়ে কোনো কথা পাওয়া যায়নি। আবার “বলুন” চাপুন, অথবা প্রশ্নটি লিখুন।'],
  ['No speech was heard in the recording. Try again, or type the question.', 'রেকর্ডিংয়ে কোনো কথা শোনা যায়নি। আবার চেষ্টা করুন, অথবা প্রশ্নটি লিখুন।'],
  ['The recording failed. Try again, or type the question.', 'রেকর্ডিং কাজ করেনি। আবার চেষ্টা করুন, অথবা প্রশ্নটি লিখুন।'],
  ['Could not turn the recording into text. Try again, or type the question.', 'রেকর্ডিংকে লেখায় বদলানো যায়নি। আবার চেষ্টা করুন, অথবা প্রশ্নটি লিখুন।'],
  ['The speech-to-text service did not answer. Try again, or type the question instead.', 'speech-to-text সেবা উত্তর দেয়নি। আবার চেষ্টা করুন, অথবা প্রশ্নটি লিখুন।'],
  ['The speech-to-text service is busy right now. Wait a moment and try again, or type the question.', 'speech-to-text সেবা এখন ব্যস্ত। একটু পরে আবার চেষ্টা করুন, অথবা প্রশ্নটি লিখুন।'],
  ['Voice-to-text is not configured on this server. Type the question instead.', 'এই server-এ voice-to-text চালু নেই। প্রশ্নটি লিখুন।'],
  ['That audio format is not supported. Try again, or type the question.', 'এই audio ফরম্যাট সমর্থিত নয়। আবার চেষ্টা করুন, অথবা প্রশ্নটি লিখুন।'],
  ['No voice recording was received. Press Speak and try again.', 'কোনো voice recording পাওয়া যায়নি। আবার “বলুন” চাপুন।'],
]);

function voiceNoticeText(message, language) {
  return language === 'bn' ? VOICE_NOTICE_BN.get(message) ?? message : message;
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
  const { config, materials, notify, learnerId, language, refreshMaterials } = useApp();
  const modes = config?.answerModes ?? [{ id: 'simple', label: 'Explain simply', description: '' }];
  const lengths = config?.answerLengths ?? [{ id: 'standard', label: 'Standard' }];

  const [mode, setMode] = useState('simple');
  const [length, setLength] = useState('standard');
  const [scope, setScope] = useState([]);
  // The saved class and subject, shown with the ask box so the student can see
  // what the teacher is adapting to, and change it on the Settings page.
  const [study, setStudy] = useState(null);
  useEffect(() => {
    let alive = true;
    api
      .learningProfile()
      .then((data) => {
        if (alive) setStudy(data.profile?.educationSummary ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  // Which source an answer may use, as three explicit choices:
  //   'material_ai' - search the material first, then explain outside it when
  //                   the material has no answer (the default for study),
  //   'material'    - only the documents ticked in the picker (or all when none),
  //   'general'     - general knowledge on purpose, with no file citation.
  // The choice is visible on screen so a general answer is never mistaken for a
  // cited one, and a follow-up keeps the same source.
  const [scopeMode, setScopeMode] = useState('material_ai');
  const [question, setQuestion] = useState('');
  // Files attached with the (+) button, a drop or a paste. An attachment is
  // uploaded as a document, so its text is searchable and its answer cites it.
  const [attachments, setAttachments] = useState([]);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);
  const [sessions, setSessions] = useState([]);
  const [sessionQuery, setSessionQuery] = useState('');
  // The conversation on screen: every stored message of the current session,
  // newest at the bottom, plus the answer being written. A question continues
  // this session instead of opening a separate page for one answer.
  const [sessionId, setSessionId] = useState(() => route?.params?.get('session') || null);
  const [thread, setThread] = useState([]);
  const [pendingQuestion, setPendingQuestion] = useState('');
  const [loadingThread, setLoadingThread] = useState(false);
  const [asking, setAsking] = useState(false);
  // Which conversation is being exported as a PDF ('current' or a session id).
  const [exportingId, setExportingId] = useState(null);
  // Which working stage is showing while a question is in flight.
  const [stage, setStage] = useState(0);
  // The answer as the model writes it. It is a draft: the verified answer opens
  // on its own page when the stream ends.
  const [liveAnswer, setLiveAnswer] = useState('');
  const [liveStage, setLiveStage] = useState(null);
  const [error, setError] = useState(null);
  const [listening, setListening] = useState(false);
  const [dictationLang, setDictationLang] = useState(() => rememberedVoiceLanguage());
  // Optional hands-free mode: when the browser finishes hearing a question and
  // this is on, the transcript is sent without pressing Ask. Off by default,
  // chosen in Answer settings.
  const [autoSendVoice, setAutoSendVoice] = useState(() => rememberedAutoSend());
  const [listeningLanguage, setListeningLanguage] = useState(null);
  // True while a recorded clip is being turned into text by the server fallback.
  const [transcribing, setTranscribing] = useState(false);
  // Reading aloud is opt-in; a student who submits a question should not get
  // unexpected audio from the answer page.
  const [readAloud, setReadAloud] = useState(false);
  // True while the assistant's answer is being read here. Without it the page
  // gave the student no way to stop the voice once it started.
  const [speaking, setSpeaking] = useState(false);
  // A message stays on screen when dictation produced nothing, so a missing
  // microphone or a denied permission cannot look like a dead button.
  const [voiceNotice, setVoiceNotice] = useState(null);
  // A finished transcript waits here for the student to read, edit and send it.
  // Speech is never sent on its own: a recogniser mistake would become a
  // question, so every transcript stops in the input first.
  const [transcriptReady, setTranscriptReady] = useState(false);
  const [requestingMic, setRequestingMic] = useState(false);
  const recognitionRef = useRef(null);
  // Read inside the recognizer's onEnd, which closes over the value from the
  // click that started listening: the ref always holds the current choice.
  const autoSendVoiceRef = useRef(autoSendVoice);
  useEffect(() => {
    autoSendVoiceRef.current = autoSendVoice;
  }, [autoSendVoice]);
  const stoppedByHandRef = useRef(false);
  // True from the press of Speak until the recognizer exists, so two presses in
  // the same frame cannot open two recognizers and two permission prompts.
  const startingRef = useRef(false);
  // Set when Ask stops the microphone: the words heard so far must not come
  // back into the input after the question was sent.
  const discardTranscriptRef = useRef(false);
  // The live answer request, so leaving the page stops it.
  const streamRef = useRef(null);
  // True while one question is in flight. The state flag disables the button on
  // the next render, but two clicks in the same frame both read the old state
  // and sent the same question twice; the ref is set before any await.
  const askingRef = useRef(false);
  const canDictate = useMemo(() => dictationSupported(), []);
  const canSpeak = useMemo(() => speechSynthesisSupported(), []);

  /** Stop the read-aloud from anywhere; the floating dock and Escape both use it. */
  const stopReading = useCallback(() => {
    stopSpeaking();
    setSpeaking(false);
  }, []);

  // Escape stops the voice, like the answer page does.
  useEffect(() => {
    if (!speaking) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') stopReading();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [speaking, stopReading]);

  const bn = language === 'bn';
  const readyMaterials = materials.filter((m) => m.status === 'ready');
  // What the (+) button offers: pictures from the gallery or camera, and the
  // same document types My Materials accepts.
  const acceptTypes = useMemo(
    () => ['image/*', ...(config?.limits?.allowedExtensions ?? [])].join(','),
    [config],
  );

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

  // Load one whole conversation, in order. The composer then continues it.
  const loadThread = useCallback(
    async (id) => {
      if (!id) {
        setThread([]);
        setSessionId(null);
        setPendingQuestion('');
        return;
      }
      setLoadingThread(true);
      try {
        const data = await api.getSession(id);
        const messages = data.session?.messages ?? [];
        setThread(messages);
        setPendingQuestion('');
        setSessionId(id);
        // Restore this conversation's own settings, so opening chat B never
        // inherits chat A's material selection or teaching mode.
        const lastUser = [...messages].reverse().find((message) => message.role === 'user');
        if (lastUser) {
          if (lastUser.mode) setMode(lastUser.mode);
          if (lastUser.scope === 'general') setScopeMode('general');
          else if (lastUser.materialIds?.length) setScopeMode('material');
          else if (lastUser.scope === 'all') setScopeMode('material');
          else if (lastUser.scope === 'material_ai') setScopeMode('material_ai');
          const ids = Array.isArray(lastUser.materialIds) ? lastUser.materialIds : [];
          setScope(ids.filter((materialId) => materials.some((material) => material.id === materialId)));
        }
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setLoadingThread(false);
      }
    },
    [notify, materials],
  );

  /** Rename a conversation; an empty or cancelled prompt changes nothing. */
  const renameSession = useCallback(
    async (session) => {
      const next = window.prompt(
        bn ? 'কথোপকথনের নতুন নাম লিখুন' : 'New name for this conversation',
        session.title,
      );
      if (next == null) return;
      const title = String(next).trim();
      if (!title || title === session.title) return;
      try {
        await api.renameSession(session.id, title);
        await loadSessions();
      } catch (err) {
        notify(err.message, 'error');
      }
    },
    [bn, loadSessions, notify],
  );

  const visibleSessions = useMemo(() => {
    const query = sessionQuery.trim().toLowerCase();
    if (!query) return sessions;
    return sessions.filter(
      (session) =>
        String(session.title ?? '').toLowerCase().includes(query) ||
        String(session.lastQuestion ?? '').toLowerCase().includes(query),
    );
  }, [sessionQuery, sessions]);

  const addFiles = useCallback(
    (list) => {
      const files = Array.from(list ?? []).filter(Boolean);
      if (files.length === 0) return;
      setAttachments((current) => {
        const room = Math.max(0, 5 - current.length);
        if (files.length > room) notify(bn ? 'একসাথে সর্বোচ্চ ৫টি ফাইল দেওয়া যায়।' : 'You can attach up to 5 files at once.', 'warning');
        return [
          ...current,
          ...files.slice(0, room).map((file) => ({
            id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            file,
            // A preview URL for pictures, and the name for a document.
            preview: file.type?.startsWith('image/') ? URL.createObjectURL(file) : null,
            name: file.name || (bn ? 'ছবি' : 'Image'),
          })),
        ];
      });
    },
    [bn, notify],
  );

  const removeAttachment = useCallback((id) => {
    setAttachments((current) => {
      const found = current.find((item) => item.id === id);
      if (found?.preview) URL.revokeObjectURL(found.preview);
      return current.filter((item) => item.id !== id);
    });
  }, []);

  // Nothing leaks: every preview URL made for an attachment is released when
  // the page closes.
  useEffect(
    () => () => {
      attachments.forEach((item) => {
        if (item.preview) URL.revokeObjectURL(item.preview);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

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

  // A session link (from the question list, or the answer page's back link)
  // opens that conversation in this thread.
  useEffect(() => {
    const requested = route?.params?.get('session');
    if (requested) loadThread(requested);
  }, [route?.params, loadThread]);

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

  const ask = useCallback(
    async (text) => {
      if (askingRef.current) return;
      const value = String(text ?? question).trim();
      if (value.length < 2) {
        notify(bn ? 'আগে একটি প্রশ্ন লিখুন।' : 'Type a question first.', 'warning');
        return;
      }
      askingRef.current = true;
      // A new question ends any dictation, so the microphone is not still
      // listening while the teacher writes. Nothing heard from here on belongs
      // in the box: the question is already sent.
      if (recognitionRef.current) {
        discardTranscriptRef.current = true;
        stoppedByHandRef.current = true;
        recognitionRef.current.stop();
        recognitionRef.current = null;
        setListening(false);
      }
      // A new question silences the previous answer, dock included.
      stopReading();
      setTranscriptReady(false);
      setVoiceNotice(null);
      setAsking(true);
      setPendingQuestion(value);
      setError(null);
      setLiveAnswer('');
      setLiveStage(null);
      const controller = new AbortController();
      streamRef.current = controller;

      try {
        // An attached picture or document is uploaded first, so the question is
        // answered from it and every claim cites it like any other material.
        let attachmentIds = [];
        if (attachments.length > 0) {
          setLiveStage(bn ? 'সংযুক্ত ফাইল যোগ করা হচ্ছে…' : 'Adding the attached file…');
          for (const item of attachments) {
            const uploaded = await api.uploadMaterial(item.file);
            const id = uploaded?.material?.id;
            if (id) attachmentIds.push(id);
          }
          if (attachmentIds.length === 0) {
            throw new Error(
              bn ? 'সংযুক্ত ফাইলটি যোগ করা যায়নি।' : 'The attached file could not be added.',
            );
          }
          if (typeof refreshMaterials === 'function') await refreshMaterials();
        }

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
        const selectedIds = attachmentIds.length > 0 ? attachmentIds : scope.length ? scope : null;
        // Choosing specific documents always keeps the answer inside those
        // documents: material + AI never mixes general knowledge into a source
        // the student explicitly named.
        const requestScope =
          attachmentIds.length > 0
            ? 'selected'
            : scopeMode === 'general'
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
            // Continue the conversation on screen; a first question starts one.
            sessionId,
          },
          {
            signal: controller.signal,
            onStatus: (status) => setLiveStage(status?.label ?? null),
            onDelta: (text) => setLiveAnswer((current) => current + text),
          },
        );
        setQuestion('');
        // The attachment is part of the library now, so the chip goes away but
        // the file stays in My Materials.
        setAttachments((current) => {
          current.forEach((item) => {
            if (item.preview) URL.revokeObjectURL(item.preview);
          });
          return [];
        });
        loadSessions();
        // The stored session is the source of truth: it holds the question and
        // the checked answer, so the thread shows exactly what was saved.
        setSessionId(result.sessionId);
        try {
          const saved = await api.getSession(result.sessionId);
          const messages = saved.session?.messages ?? [];
          setThread(messages);
          setPendingQuestion('');
          // "Read answers aloud" still works in the thread: the newest answer is
          // spoken once, and only when the student asked for it. The dock below
          // shows a Stop button while it plays.
          if (readAloud && canSpeak) {
            const last = [...messages].reverse().find((message) => message.role === 'assistant');
            if (last?.content) {
              const started = speakText(last.content, {
                lang: 'auto',
                onEnd: () => setSpeaking(false),
                onError: () => setSpeaking(false),
              });
              setSpeaking(Boolean(started));
            }
          }
        } catch {
          /* the answer is stored; opening the session again will show it */
        }
      } catch (err) {
        setPendingQuestion('');
        setError(err);
        setLiveAnswer('');
        notify(err.message, 'error');
      } finally {
        streamRef.current = null;
        askingRef.current = false;
        setAsking(false);
      }
    },
    [question, mode, length, scope, scopeMode, sessionId, notify, loadSessions, readAloud, canSpeak, attachments, bn, refreshMaterials],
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
    if (requestingMic || startingRef.current) return;
    startingRef.current = true;
    stopReading();
    setError(null);
    setVoiceNotice(null);
    // The review buttons belong to a finished transcript, not to the attempt
    // that is starting now.
    setTranscriptReady(false);
    setTranscribing(false);

    // Open the microphone before starting the recognizer. The recognizer reports
    // every kind of refusal as one vague error, and a page whose policy forbids
    // capture fails without even asking - which is exactly why Speak used to do
    // nothing at all. This step asks properly and explains any refusal.
    setRequestingMic(true);
    const access = await requestMicrophoneAccess();
    setRequestingMic(false);
    if (!access.ok) {
      startingRef.current = false;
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
    discardTranscriptRef.current = false;
    // Dictation adds to the words already in the box: a student who typed half
    // a question and then spoke the rest keeps both parts.
    const said = String(draft ?? '').trim();
    const prefix = said ? `${said} ` : '';
    const recognition = startDictation({
      language: speechLanguage,
      // If browser recognition is missing or its speech service fails, record
      // the question and let the server turn it into text.
      transcribe: (audio, transcriptLanguage) => api.transcribeVoice(audio, transcriptLanguage),
      onTranscribing: () => setTranscribing(true),
      onInterim: (text) => setQuestion(`${prefix}${text}`),
      onError: (message) => {
        voiceFailed = true;
        const translated = voiceNoticeText(message, language);
        setVoiceNotice(translated);
        notify(translated, 'error');
      },
      onEnd: (finalText) => {
        recognitionRef.current = null;
        startingRef.current = false;
        setListening(false);
        setListeningLanguage(null);
        setTranscribing(false);
        // Ask stopped the microphone to send the question; late words must not
        // be written into the empty box afterwards.
        if (discardTranscriptRef.current) {
          discardTranscriptRef.current = false;
          return;
        }
        const spoken = String(finalText ?? '').trim();
        const transcript = `${prefix}${spoken}`.trim();
        if (spoken.length >= 2) {
          setQuestion(transcript);
          if (autoSendVoiceRef.current) {
            // Hands-free mode chosen in Answer settings: send what was heard
            // straight away, without waiting for the Ask button.
            setTranscriptReady(false);
            setVoiceNotice(null);
            ask(transcript);
            return;
          }
          // Default: the transcript lands in the box and stays there. The
          // student reads and edits it, then presses Ask.
          setTranscriptReady(true);
          setVoiceNotice(
            voiceNoticeText(
              'Transcript ready. Check the text, edit anything the browser misheard, then press Ask.',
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
    startingRef.current = false;
  }, [question, listening, canDictate, requestingMic, dictationLang, language, notify, ask]);

  const displayedMessages = useMemo(
    () => (pendingQuestion ? [...thread, { role: 'user', content: pendingQuestion }] : thread),
    [pendingQuestion, thread],
  );
  const activeMode = modes.find((item) => item.id === mode);
  const sourceLabel =
    scopeMode === 'general'
      ? bn ? 'সাধারণ জ্ঞান' : 'General knowledge'
      : scopeMode === 'material'
        ? bn ? 'শুধু উপকরণ' : 'Material only'
        : bn ? 'উপকরণ + AI' : 'Material + AI';

  const downloadCurrentPdf = useCallback(async () => {
    if (!thread.length || exportingId) return;
    setExportingId('current');
    try {
      const title =
        sessions.find((session) => session.id === sessionId)?.title ??
        truncate(
          String(thread.find((message) => message.role === 'user')?.content ?? '').trim(),
          60,
        ) ??
        (bn ? 'AI Teacher কথোপকথন' : 'AI Teacher conversation');
      const result = await downloadChatPdf({ title, messages: thread, language });
      notify(
        bn
          ? `PDF ডাউনলোড হয়েছে (${result.pageCount} পৃষ্ঠা)`
          : `PDF downloaded (${result.pageCount} page${result.pageCount === 1 ? '' : 's'})`,
        'success',
      );
    } catch (err) {
      notify(err?.message || (bn ? 'PDF তৈরি করা যায়নি।' : 'Could not create the PDF.'), 'error');
    } finally {
      setExportingId(null);
    }
  }, [bn, exportingId, language, notify, sessionId, sessions, thread]);

  const downloadSessionPdf = useCallback(
    async (session) => {
      if (!session?.id || exportingId) return;
      setExportingId(session.id);
      try {
        const data = await api.getSession(session.id);
        const messages = data.session?.messages ?? [];
        if (!messages.length) {
          throw new Error(bn ? 'এই কথোপকথনে কোনো বার্তা নেই।' : 'This conversation has no messages to export.');
        }
        const result = await downloadChatPdf({
          title: data.session?.title || session.title,
          messages,
          language,
        });
        notify(
          bn
            ? `PDF ডাউনলোড হয়েছে (${result.pageCount} পৃষ্ঠা)`
            : `PDF downloaded (${result.pageCount} page${result.pageCount === 1 ? '' : 's'})`,
          'success',
        );
      } catch (err) {
        notify(err?.message || (bn ? 'PDF তৈরি করা যায়নি।' : 'Could not create the PDF.'), 'error');
      } finally {
        setExportingId(null);
      }
    },
    [bn, exportingId, language, notify],
  );

  const hasConversation = thread.length > 0 || asking || loadingThread;

  return (
    <div className={`page chat chat--ask${hasConversation ? ' chat--conversation' : ''}`}>
      {thread.length > 0 || asking || loadingThread ? (
        <Card
          className="chat__thread-card"
          title={bn ? 'কথোপকথন' : 'Conversation'}
          subtitle={
            bn
              ? 'প্রতিটি প্রশ্ন ও উত্তর নিচে নিচে সাজানো থাকে — ঠিক চ্যাটের মতো।'
              : 'Every question and answer stays here, newest at the bottom, like a chat.'
          }
          actions={
            <div className="chat__thread-actions">
              <Button
                variant="secondary"
                size="sm"
                icon="download"
                disabled={asking || loadingThread || !thread.length || exportingId === 'current'}
                onClick={downloadCurrentPdf}
                title={
                  asking || loadingThread
                    ? bn
                      ? 'উত্তর শেষ হলে PDF ডাউনলোড করা যাবে'
                      : 'You can download the PDF when the answer finishes'
                    : bn
                      ? 'পুরো কথোপকথন PDF হিসেবে ডাউনলোড করুন'
                      : 'Download this whole conversation as a PDF'
                }
              >
                {exportingId === 'current'
                  ? bn
                    ? 'PDF তৈরি হচ্ছে…'
                    : 'Preparing PDF…'
                  : bn
                    ? 'PDF ডাউনলোড'
                    : 'Download PDF'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon="plus"
                onClick={() => {
                  setThread([]);
                  setSessionId(null);
                  setQuestion('');
                  setError(null);
                }}
              >
                {bn ? 'নতুন কথোপকথন' : 'New chat'}
              </Button>
            </div>
          }
        >
          {loadingThread && thread.length === 0 ? (
            <p className="muted">
              <Spinner size={16} /> {bn ? 'কথোপকথন খোলা হচ্ছে…' : 'Opening the conversation…'}
            </p>
          ) : (
            <ChatThread
              sessionId={sessionId}
              messages={displayedMessages}
              liveAnswer={liveAnswer}
              asking={asking}
              bn={bn}
              onOpenAnswer={(index) =>
                navigate(`/chat/answer?session=${encodeURIComponent(sessionId)}&m=${index}`)
              }
            />
          )}
        </Card>
      ) : null}

      {thread.length === 0 && !asking && !loadingThread ? (
        <Card
          className="chat__welcome"
          title={bn ? 'আজ কী শিখতে চান?' : 'What are you studying today?'}
          subtitle={
            bn
              ? 'নিচে প্রশ্ন লিখুন। আপনার উপকরণ বেছে নিন, অথবা সাধারণ জ্ঞানের প্রশ্ন করুন।'
              : 'Ask in the box below. Choose study materials or ask a general knowledge question.'
          }
        >
          {starterPrompts.length ? (
            <div className="chat__starters">
              {starterPrompts.map((prompt) => (
                <button key={prompt} type="button" className="starter" onClick={() => ask(prompt)}>
                  <Icon name="lightbulb" size={15} />
                  <span>{prompt}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">{bn ? 'একটি প্রশ্ন দিয়ে কথোপকথন শুরু করুন।' : 'Start a conversation with a question.'}</p>
          )}
        </Card>
      ) : null}

      <Card
        className="chat__ask"
        title={bn ? 'AI শিক্ষককে বার্তা লিখুন' : 'Message AI Teacher'}
        subtitle={
          study?.levelLabel ? (
            <span className="chat__study-badge">
              <Icon name="user" size={13} />
              {bn ? 'উত্তর এই স্তরে দেওয়া হবে: ' : 'Answers are written for: '}
              <strong>
                {[study.levelLabel, study.subjectLabel, study.chapter].filter(Boolean).join(' · ')}
              </strong>
              {' — '}
              <a href="#/settings">{bn ? 'পরিবর্তন করুন' : 'Change in Settings'}</a>
            </span>
          ) : undefined
        }
      >
        <form
          className={`composer composer--flush${dragging ? ' composer--drop' : ''}`}
          onSubmit={(e) => {
            e.preventDefault();
            ask();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            addFiles(e.dataTransfer.files);
          }}
        >
          <details className="chat__settings">
            <summary className="chat__settings-summary">
              <span>{bn ? 'উত্তরের ধরন ও উৎস' : 'Answer settings'}</span>
              <span className="chat__settings-current">
                {bn ? MODE_BN[mode]?.label ?? activeMode?.label : activeMode?.label} · {sourceLabel}
              </span>
            </summary>
            <div className="chat__settings-body">
              <ModeControls modes={modes} lengths={lengths} mode={mode} length={length} onMode={setMode} onLength={setLength} bn={bn} />
              <ModeHint modes={modes} mode={mode} bn={bn} />
              {canSpeak ? (
                <label className="composer__switch">
                  <input
                    type="checkbox"
                    checked={readAloud}
                    onChange={(e) => {
                      setReadAloud(e.target.checked);
                      if (!e.target.checked) stopReading();
                    }}
                  />
                  <span>{bn ? 'উত্তর জোরে পড়ে শোনাও' : 'Read answers aloud'}</span>
                </label>
              ) : null}
              {canDictate ? (
                <label className="composer__switch">
                  <input
                    type="checkbox"
                    checked={autoSendVoice}
                    onChange={(e) => {
                      const next = rememberAutoSend(e.target.checked);
                      autoSendVoiceRef.current = next;
                      setAutoSendVoice(next);
                    }}
                  />
                  <span>
                    {bn
                      ? 'ভয়েসে বলা শেষ হলে প্রশ্ন নিজে থেকেই পাঠাও'
                      : 'Send voice questions automatically'}
                  </span>
                </label>
              ) : null}
              <div className="composer__switch" role="radiogroup" aria-label={bn ? 'উত্তরের উৎস' : 'Answer source'}>
                <label className="composer__switch">
                  <input type="radio" name="answer-scope" checked={scopeMode === 'material_ai'} onChange={() => setScopeMode('material_ai')} />
                  <span>{bn ? 'উপকরণ + AI শিক্ষক' : 'Material + AI teacher'}</span>
                </label>
                <label className="composer__switch">
                  <input type="radio" name="answer-scope" checked={scopeMode === 'material'} onChange={() => setScopeMode('material')} />
                  <span>{bn ? 'শুধু উপকরণ থেকে' : 'Material only'}</span>
                </label>
                <label className="composer__switch">
                  <input type="radio" name="answer-scope" checked={scopeMode === 'general'} onChange={() => setScopeMode('general')} />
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
                          : `The question is searched in all ${readyMaterials.length} ready material${readyMaterials.length === 1 ? '' : 's'}. If the material does not cover it, nothing is guessed.`}
                  </p>
                </>
              )}
            </div>
          </details>

          <div className="composer__input">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={acceptTypes}
              className="sr-only"
              aria-label={bn ? 'ছবি বা নথি বাছুন' : 'Choose an image or document'}
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            {attachments.length ? (
              <ul className="composer__attachments" aria-label={bn ? 'সংযুক্ত ফাইল' : 'Attachments'}>
                {attachments.map((item) => (
                  <li key={item.id} className="composer__attachment">
                    {item.preview ? (
                      <img src={item.preview} alt={item.name} />
                    ) : (
                      <span className="composer__attachment-file" aria-hidden="true">
                        <Icon name="library" size={16} />
                      </span>
                    )}
                    <span className="composer__attachment-name">{item.name}</span>
                    <button
                      type="button"
                      className="composer__attachment-remove"
                      aria-label={bn ? `${item.name} সরান` : `Remove ${item.name}`}
                      onClick={() => removeAttachment(item.id)}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {dragging ? (
              <p className="composer__hint composer__hint--live">
                <Icon name="library" size={13} />{' '}
                {bn ? 'এখানে ছবি বা ফাইল ছেড়ে দিন' : 'Drop a picture or a file here'}
              </p>
            ) : null}
            {listening ? (
              <p className="composer__hint composer__hint--live">
                <Icon name="mic" size={13} />{' '}
                {transcribing ? (
                  bn ? 'ভয়েস থেকে লেখা তৈরি হচ্ছে…' : 'Turning your voice into text…'
                ) : (
                  <>
                    Listening (
                    {(listeningLanguage ?? dictationLang) === 'bn-BD'
                      ? 'বাংলা'
                      : (listeningLanguage ?? dictationLang) === 'en-US'
                        ? 'English'
                        : 'auto'}
                    ) — {bn
                      ? autoSendVoice
                        ? 'বলুন। কথা থামলেই প্রশ্নটি নিজে থেকে পাঠানো হবে।'
                        : 'বলুন। থামার পর লেখাটি দেখে ঠিক করে “জিজ্ঞাসা করুন” চাপুন।'
                      : autoSendVoice
                        ? 'Speak. When you stop, the question is sent automatically.'
                        : 'Speak. When you stop, check the words, edit them if needed, then press Ask.'}
                  </>
                )}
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
              rows={2}
              value={question}
              maxLength={config?.limits?.chatQuestionMaxChars ?? 2000}
              placeholder={
                bn
                  ? 'আপনার উপকরণের কোনো বিষয় নিয়ে জিজ্ঞাসা করুন, বা আটকে থাকা প্রশ্ন লিখুন…'
                  : 'Ask about a topic in your material, or paste a question you are stuck on…'
              }
              onChange={(e) => setQuestion(e.target.value)}
              onPaste={(e) => {
                // A screenshot pasted with Ctrl+V becomes an attachment, like a
                // chat app, instead of a base64 string in the question.
                const files = Array.from(e.clipboardData?.files ?? []);
                if (files.length > 0) {
                  e.preventDefault();
                  addFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) {
                  e.preventDefault();
                  ask();
                }
              }}
            />
            <div className="composer__actions">
              <span className="composer__count">
                {question.length}/{config?.limits?.chatQuestionMaxChars ?? 2000} · {bn ? 'Enter পাঠায় · Shift+Enter নতুন লাইন' : 'Enter to send · Shift+Enter for a new line'}
              </span>
              <div className="composer__send">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon="plus"
                  className="composer__attach"
                  disabled={asking}
                  title={bn ? 'ছবি বা নথি যোগ করুন' : 'Add a picture or a document'}
                  aria-label={bn ? 'ছবি বা নথি যোগ করুন' : 'Add a picture or a document'}
                  onClick={() => fileRef.current?.click()}
                >
                  {bn ? 'ছবি / ফাইল' : 'Image / file'}
                </Button>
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
                        setDictationLang(rememberVoiceLanguage(e.target.value));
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
              <details className="composer__voice-help">
                <summary>{bn ? 'ভয়েস ইনপুট সম্পর্কে' : 'About voice input'}</summary>
                <p className="muted-xs">
                  {bn
                    ? 'স্বয়ংক্রিয় (Auto) আপনার লেখা বা অ্যাপের ভাষা ধরে একটি ভাষা বেছে নেয়; মিশ্র বাংলা-ইংরেজি (Banglish) ভুল শোনা হতে পারে। স্বয়ংক্রিয় পাঠানো বন্ধ থাকলে কথা থামার পর লেখা দেখে সম্পাদনা করে “জিজ্ঞাসা করুন” চাপুন; Answer settings থেকে এটি চালু করা যায়। ব্রাউজারের স্পিচ সেবা কাজ না করলে LearnSphere রেকর্ডিংটি শুধু লেখায় বদলানোর জন্য নিজের AI সেবায় পাঠায় এবং তা সংরক্ষণ করে না; সাধারণ অবস্থায় অডিও ব্রাউজারের বাইরে যায় না।'
                    : 'Auto chooses a recognition language from your draft or app language; mixed Bangla-English/Banglish may be misheard. With auto-send off (the default), review and edit the transcript, then press Ask; turn auto-send on in Answer settings. If the browser speech service is unavailable, LearnSphere sends the recording to its AI service only to turn it into text and does not store it; otherwise audio stays in the browser.'}
                </p>
              </details>
            ) : null}
          </div>
        </form>

        {asking && !liveAnswer ? (
          <p className="composer__hint composer__hint--live">
            <Spinner size={14} /> {liveStage ?? (bn ? 'আপনার উপকরণ থেকে কাজ হচ্ছে…' : 'Working from your material…')}
          </p>
        ) : null}

        {error ? (
          <ErrorPanel
            error={error}
            title={bn ? 'প্রশ্নটির উত্তর দেওয়া যায়নি' : 'That question failed'}
            onRetry={() => ask()}
          />
        ) : null}

      </Card>

      <Card
        className="chat__recent"
        title={bn ? 'কথোপকথন' : 'Conversations'}
        actions={
          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            onClick={() => {
              setThread([]);
              setSessionId(null);
              setQuestion('');
              setPendingQuestion('');
              setError(null);
              setLiveAnswer('');
              navigate('/chat');
            }}
          >
            {bn ? 'নতুন চ্যাট' : 'New chat'}
          </Button>
        }
      >
        <label className="sr-only" htmlFor="chat-session-search">
          {bn ? 'কথোপকথন খুঁজুন' : 'Search conversations'}
        </label>
        <input
          id="chat-session-search"
          className="ls-input chat__session-search"
          type="search"
          value={sessionQuery}
          onChange={(event) => setSessionQuery(event.target.value)}
          placeholder={bn ? 'কথোপকথন খুঁজুন…' : 'Search conversations…'}
        />
        {sessions.length === 0 ? (
          <p className="muted">
            {bn ? 'আপনার নতুন চ্যাটগুলো এখানে সেভ হবে।' : 'Your chats will appear here as you ask questions.'}
          </p>
        ) : visibleSessions.length === 0 ? (
          <p className="muted">
            {bn ? 'এই নামে কোনো কথোপকথন নেই।' : 'No conversation matches that search.'}
          </p>
        ) : (
          <ul className="question-list">
            {visibleSessions.map((session) => (
              <li key={session.id} className={`question-row${session.id === sessionId ? ' question-row--active' : ''}`}>
                <a className="question-row__link" href={`#/chat?session=${encodeURIComponent(session.id)}`}>
                  <span className="question-row__title">{session.title}</span>
                  <span className="question-row__meta">
                    {session.messageCount} {bn ? 'বার্তা' : `message${session.messageCount === 1 ? '' : 's'}`} ·{' '}
                    {formatRelative(session.updatedAt)}
                  </span>
                </a>
                <button
                  type="button"
                  className="session__download"
                  disabled={Boolean(exportingId)}
                  aria-label={bn ? `PDF ডাউনলোড: ${session.title}` : `Download PDF: ${session.title}`}
                  title={bn ? 'এই কথোপকথন PDF হিসেবে ডাউনলোড করুন' : 'Download this conversation as a PDF'}
                  onClick={() => downloadSessionPdf(session)}
                >
                  <Icon name="download" size={13} />
                  <span>{exportingId === session.id ? '…' : 'PDF'}</span>
                </button>
                <button
                  type="button"
                  className="session__rename"
                  aria-label={bn ? `নাম বদলান: ${session.title}` : `Rename conversation ${session.title}`}
                  onClick={() => renameSession(session)}
                >
                  {bn ? 'নাম' : 'Rename'}
                </button>
                <button
                  type="button"
                  className="session__delete"
                  aria-label={bn ? `প্রশ্নটি মুছুন: ${session.title}` : `Delete question ${session.title}`}
                  onClick={async () => {
                    const confirmed = window.confirm(
                      bn
                        ? `“${session.title}” মুছে ফেলবেন? এটি ফেরানো যাবে না।`
                        : `Delete “${session.title}”? This cannot be undone.`,
                    );
                    if (!confirmed) return;
                    try {
                      await api.deleteSession(session.id);
                      // Deleting the conversation on screen must also clear it,
                      // or the composer would continue a deleted session.
                      if (sessionId === session.id) {
                        setThread([]);
                        setSessionId(null);
                        setPendingQuestion('');
                        navigate('/chat');
                      }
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

      {/* The answer is read here, not only on the answer page, so the stop
          control travels with it: a spoken answer had no way to be silenced. */}
      {speaking ? (
        <div className="voice-dock" role="status" aria-live="polite">
          <span className="voice-dock__bars" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="voice-dock__label">
            {bn ? 'উত্তরটি পড়ে শোনানো হচ্ছে' : 'Reading the answer aloud'}
          </span>
          <button type="button" className="voice-dock__stop" onClick={stopReading}>
            <Icon name="stop" size={13} />
            <span>{bn ? 'থামুন' : 'Stop'}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
