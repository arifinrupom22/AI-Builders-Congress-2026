/**
 * Browser speech helpers: dictation in, spoken answers out.
 *
 * Kept in one module because both directions share the same two rules:
 *   - the browser may not support it (Firefox has no speech recognition, and a
 *     page can be denied microphone access), so every entry point reports that
 *     instead of throwing,
 *   - what is read aloud is the answer as a person would say it: citations,
 *     markdown markers and code fences are removed first.
 *
 * Browser speech recognition is preferred. When it is missing or fails, the
 * caller may pass a `transcribe` function: the browser records the question
 * with MediaRecorder and sends it through that function (the server's speech-
 * to-text fallback). Audio leaves the browser only in that fallback.
 */

const MAX_UTTERANCE_CHARS = 220;
/** How long to wait for a voice list that is still loading. */
const VOICE_WAIT_MS = 4500;
/** How often that wait re-checks the list: online voices arrive late. */
const VOICE_POLL_MS = 250;
/** How long a microphone permission prompt may stay unanswered. */
const MIC_ACCESS_TIMEOUT_MS = 20000;
/**
 * How long recognition may run before any word is heard.
 *
 * A recognizer that never fires `result` and never fires `end` leaves the
 * microphone open for ever and the Speak button stuck on "Stop". The watchdog
 * ends that attempt with a readable message instead.
 */
const NO_SPEECH_TIMEOUT_MS = 15000;
/** Longest fallback recording; the server accepts up to about a minute. */
const RECORDING_MAX_MS = 60000;

/** Bumped by every spoken answer and every Stop, so a late start stays silent. */
let speechSession = 0;
let speechPaused = false;

/** The recognition constructor, or null where the browser has none. */
export function getSpeechRecognition() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}

export function speechRecognitionSupported() {
  return Boolean(getSpeechRecognition());
}

/** Can the browser record a short clip for the server speech-to-text fallback? */
export function audioRecordingSupported() {
  if (typeof window === 'undefined') return false;
  if (typeof window.MediaRecorder !== 'function') return false;
  return typeof window.navigator?.mediaDevices?.getUserMedia === 'function';
}

/** Voice input is available through browser recognition or server fallback. */
export function dictationSupported() {
  return speechRecognitionSupported() || audioRecordingSupported();
}

export function speechSynthesisSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function'
  );
}

/** Every voice the browser will offer, safely (the API can be missing here). */
export function listVoices() {
  try {
    return window.speechSynthesis?.getVoices?.() ?? [];
  } catch {
    return [];
  }
}

/**
 * Ask the browser to load its voice list now.
 *
 * The list is empty on the first frames of a page, and a browser only fetches
 * its online voices (the free Bangla ones Microsoft Edge ships) after a while.
 * Asking at mount means the list is usually complete by the first Listen press.
 */
export function primeSpeechSynthesis() {
  if (!speechSynthesisSupported()) return;
  try {
    const synth = window.speechSynthesis;
    synth.getVoices?.();
    synth.addEventListener?.('voiceschanged', () => synth.getVoices?.(), { once: true });
  } catch {
    /* a browser without the event still speaks; it just loads later */
  }
}

/** Where the chosen voice language is remembered between pages and visits. */
const VOICE_LANGUAGE_KEY = 'learnsphere.dictationLanguage';

export const VOICE_LANGUAGE_OPTIONS = [
  // Auto follows the student's own words (typed draft, then the answer on
  // screen), so speaking English in a Bangla interface is still recognised as
  // English instead of being written down as Bangla-sounding nonsense.
  { id: 'auto', label: 'Auto' },
  { id: 'bn-BD', label: 'বাংলা' },
  { id: 'en-US', label: 'English' },
];

/** The voice language last chosen here, or "auto" to follow the text. */
export function rememberedVoiceLanguage() {
  try {
    const saved = window.localStorage.getItem(VOICE_LANGUAGE_KEY);
    if (saved && VOICE_LANGUAGE_OPTIONS.some((option) => option.id === saved)) return saved;
  } catch {
    /* private mode can block storage; "auto" still works */
  }
  return 'auto';
}

/** Remember the voice language, so asking and listening agree on it. */
export function rememberVoiceLanguage(id) {
  const next = VOICE_LANGUAGE_OPTIONS.some((option) => option.id === id) ? id : 'auto';
  try {
    window.localStorage.setItem(VOICE_LANGUAGE_KEY, next);
  } catch {
    /* the choice simply is not remembered */
  }
  return next;
}

/** Where the auto-send choice for dictation is remembered. */
const VOICE_AUTO_SEND_KEY = 'learnsphere.voiceAutoSend';

/**
 * Should a finished transcript be sent without pressing Ask?
 *
 * Off by default: a misheard word would become a question. A student who
 * prefers hands-free use can turn it on in Answer settings, and the choice is
 * remembered on this device.
 */
export function rememberedAutoSend() {
  try {
    return window.localStorage.getItem(VOICE_AUTO_SEND_KEY) === 'on';
  } catch {
    return false;
  }
}

/** Remember the auto-send choice. */
export function rememberAutoSend(enabled) {
  const next = Boolean(enabled);
  try {
    window.localStorage.setItem(VOICE_AUTO_SEND_KEY, next ? 'on' : 'off');
  } catch {
    /* the choice simply is not remembered */
  }
  return next;
}

/** Best default for this browser, falling back to English. */
export function defaultVoiceLanguage() {
  try {
    return /^bn/i.test(window.navigator?.language ?? '') ? 'bn-BD' : 'en-US';
  } catch {
    return 'en-US';
  }
}

/**
 * Which voice suits a piece of text: Bangla script gets a Bangla voice.
 *
 * Combining marks (\p{M}) count as letters here on purpose. Bangla vowel signs
 * are marks rather than letters, so a Bangla sentence measured with \p{L} along
 * looks like it has far fewer Bangla characters than it does, and a Bangla
 * answer with a few English technical terms could be handed to an English
 * voice - which then reads the Bangla script as gibberish.
 */
export function speechLanguageFor(text) {
  const value = String(text ?? '');
  const letters = value.match(/[\p{L}\p{M}]/gu) ?? [];
  if (letters.length === 0) return 'en-US';
  const bangla = letters.filter((char) => /[\u0980-\u09FF]/.test(char)).length;
  return bangla / letters.length >= 0.2 ? 'bn-BD' : 'en-US';
}

// SpeechRecognition accepts one locale per recording. In Auto mode, recognize
// a typed romanised-Bangla draft as Bengali so it does not choose en-US merely
// because the draft uses Latin letters.
const ROMANISED_BANGLA_HINTS = new Set([
  'ami', 'amra', 'apni', 'tumi', 'ki', 'kii', 'kivabe', 'kibhabe', 'vabe', 'bhabe', 'keno', 'kano',
  'kemon', 'kotha', 'kothay', 'koto', 'mane', 'bolo', 'bolun', 'dao', 'din', 'koro', 'korbo', 'kore',
  'ache', 'achhe', 'hoy', 'hobe', 'holo', 'theke', 'jonno', 'sathe', 'nei', 'nai', 'bujhao', 'bujhte',
  'likho', 'lagbe', 'dekhao', 'ekhon', 'ajke',
]);
const BANGLISH_QUESTION_HINTS = new Set([
  'ki', 'kii', 'kivabe', 'kibhabe', 'keno', 'kano', 'kemon', 'kotha', 'kothay', 'koto', 'bujhao', 'bujhte', 'bolo', 'bolun',
]);

export function looksLikeBanglish(text) {
  const words = String(text ?? '').toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0) return false;
  const hits = words.filter((word) => ROMANISED_BANGLA_HINTS.has(word));
  return words.some((word) => BANGLISH_QUESTION_HINTS.has(word)) || (hits.length >= 2 && hits.length / words.length >= 0.2);
}

/** Language hint for a transcript; romanised Bangla is still a Bangla question. */
export function transcriptSpeechLanguage(text) {
  return speechLanguageFor(text) === 'bn-BD' || looksLikeBanglish(text) ? 'bn-BD' : 'en-US';
}

/**
 * Turn a markdown answer into something worth hearing.
 *
 * Read verbatim, an answer says "asterisk asterisk short answer asterisk
 * asterisk" and "S one". This keeps the words and drops the notation.
 */
export function plainTextForSpeech(markdown) {
  let text = String(markdown ?? '');

  // Fenced code is not useful read aloud; name it instead of spelling it out.
  text = text.replace(/```[\s\S]*?```/g, ' (code example) ');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
  // Citation markers and live-web markers are visual affordances, not words.
  text = text.replace(/\[[SW]\d+\]/g, '');
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/^\s*[-*+•]\s+/gm, '');
  text = text.replace(/^\s*\d+[.)]\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/(\*\*|__)(.*?)\1/g, '$2');
  text = text.replace(/(\*|_)(.*?)\1/g, '$2');
  text = text.replace(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/gm, '');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

/** Split long text into sentence-sized utterances the synthesizer can queue. */
export function splitForSpeech(text, maxChars = MAX_UTTERANCE_CHARS) {
  const sentences = String(text ?? '')
    .split(/(?<=[.!?।])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && current.length + sentence.length + 1 > maxChars) {
      chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * The voice for a language tag, or null when this browser has none.
 *
 * An exact tag wins (bn-BD over bn-IN), then any voice in the same language.
 * Returning null matters: a browser with only English voices used to be handed
 * Bangla text with no voice set, fell back to its default English voice, and
 * read Bangla script in English pronunciation - which sounds like a different
 * language entirely. Callers now stop and explain instead.
 */
export function findVoice(voices, language) {
  const wanted = String(language ?? '').toLowerCase();
  if (!wanted) return null;
  const prefix = wanted.slice(0, 2);
  // Same language only: an English voice reading Bangla script is not a match.
  const matching = (Array.isArray(voices) ? voices : []).filter((voice) =>
    String(voice?.lang ?? '').toLowerCase().startsWith(prefix),
  );
  if (matching.length === 0) return null;
  const region = (voice) => (String(voice.lang ?? '').toLowerCase() === wanted ? 0 : 1);
  // Within the language, the better-sounding voice wins: Edge's online natural
  // Bangla voices sound like a person, the offline fallbacks sound like a robot.
  const quality = (voice) =>
    /natural|neural|online/i.test(String(voice?.name ?? '')) ? 0 : voice?.localService === false ? 1 : 2;
  return [...matching].sort((a, b) => region(a) - region(b) || quality(a) - quality(b))[0];
}

/** Does this browser have a voice for the language tag? */
export function hasVoiceFor(language) {
  try {
    return Boolean(findVoice(window.speechSynthesis.getVoices?.() ?? [], language));
  } catch {
    return false;
  }
}

/**
 * Ask the browser for the microphone, and say why it was refused.
 *
 * Speech recognition fails with one vague error for every cause: a blocked
 * permission, a page policy that forbids capture, an insecure origin, a busy
 * device. Opening the microphone first turns those into one readable message,
 * so a student sees what to fix instead of a button that appears dead.
 *
 * Returns { ok: true } once access is granted, or { ok: false, message }.
 */
export async function requestMicrophoneAccess() {
  if (typeof window === 'undefined') {
    return { ok: false, message: 'Voice input needs a browser.' };
  }
  // Capture is only allowed on https:// (or localhost). A plain-http page gets
  // no prompt at all, which is indistinguishable from a broken microphone.
  if (window.isSecureContext === false) {
    return {
      ok: false,
      message: 'Voice input needs a secure page. Open this site over https:// and try again.',
    };
  }
  const media = window.navigator?.mediaDevices;
  if (typeof media?.getUserMedia !== 'function') {
    // Some browsers expose speech recognition without the media API; let the
    // recognizer try instead of refusing on their behalf.
    return { ok: true };
  }
  try {
    // A permission prompt nobody answers leaves this promise pending forever,
    // which would keep the button spinning. Give up after a while instead.
    const stream = await Promise.race([
      media.getUserMedia({ audio: true }),
      new Promise((_, reject) =>
        window.setTimeout(() => reject({ name: 'TimeoutError' }), MIC_ACCESS_TIMEOUT_MS),
      ),
    ]);
    // The recognizer opens its own capture; this one only proves the permission.
    for (const track of stream?.getTracks?.() ?? []) track.stop();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: microphoneErrorMessage(error) };
  }
}

/** One readable reason for a microphone failure, shared by both capture paths. */
function microphoneErrorMessage(error) {
  const reasons = {
    NotAllowedError:
      'Microphone access was blocked. Click the microphone icon in the address bar, choose Allow, then press Speak again.',
    PermissionDeniedError:
      'Microphone access was blocked. Click the microphone icon in the address bar, choose Allow, then press Speak again.',
    NotFoundError: 'No microphone was found. Connect one, then press Speak again.',
    DevicesNotFoundError: 'No microphone was found. Connect one, then press Speak again.',
    NotReadableError: 'The microphone is being used by another app. Close it, then press Speak again.',
    TrackStartError: 'The microphone is being used by another app. Close it, then press Speak again.',
    SecurityError: 'This page is not allowed to use the microphone. Open it over https:// and try again.',
    OverconstrainedError: 'The selected microphone cannot be used. Pick another input device and try again.',
    TimeoutError:
      'The microphone permission prompt is still waiting. Allow it in the browser (the microphone icon in the address bar), then press Speak again.',
  };
  return (
    reasons[error?.name] ??
    'The microphone could not be opened. Check the site permissions and that a microphone is connected.'
  );
}

/** The recording type this browser can encode, or "" to use its default. */
function pickRecorderMime() {
  if (typeof window === 'undefined' || typeof window.MediaRecorder !== 'function') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  for (const type of candidates) {
    try {
      if (typeof window.MediaRecorder.isTypeSupported !== 'function' || window.MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    } catch {
      /* try the next one */
    }
  }
  return '';
}

/**
 * Record a clip and hand it to `transcribe` when the student presses Stop.
 *
 * This is the fallback when the browser's own speech recognition is missing or
 * its speech service fails. The returned controller has the same stop/abort
 * shape as a recognizer, so the page does not need two listening flows.
 */
function startRecorderDictation({
  language,
  transcribe,
  onFinal,
  onError,
  onEnd,
  onTranscribing,
  maxMs = RECORDING_MAX_MS,
} = {}) {
  let stream = null;
  let recorder = null;
  let recorderMime = '';
  let chunks = [];
  let timer = null;
  let aborted = false;
  let finished = false;

  const clearTimer = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };
  const releaseStream = () => {
    for (const track of stream?.getTracks?.() ?? []) {
      try {
        track.stop();
      } catch {
        /* track already ended */
      }
    }
    stream = null;
  };
  const finish = (text, errorMessage) => {
    if (finished) return;
    finished = true;
    clearTimer();
    if (errorMessage) onError?.(errorMessage);
    const value = String(text ?? '').trim();
    if (value) onFinal?.(value);
    onEnd?.(value);
  };

  const begin = async () => {
    try {
      stream = await window.navigator.mediaDevices.getUserMedia({ audio: true });
      if (aborted) {
        releaseStream();
        finish('');
        return;
      }
      const mime = pickRecorderMime();
      recorder = mime ? new window.MediaRecorder(stream, { mimeType: mime }) : new window.MediaRecorder(stream);
      recorderMime = recorder.mimeType || mime || 'audio/webm';
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        releaseStream();
        finish('', 'The recording failed. Try again, or type the question.');
      };
      recorder.onstop = async () => {
        clearTimer();
        releaseStream();
        recorder = null;
        if (aborted) {
          finish('');
          return;
        }
        const blob = new Blob(chunks, { type: chunks[0]?.type || recorderMime || 'audio/webm' });
        chunks = [];
        if (blob.size < 512) {
          finish('', 'No speech was recorded. Press Speak and try again, or type the question.');
          return;
        }
        onTranscribing?.();
        try {
          const result = await transcribe(blob, language);
          const text = typeof result === 'string' ? result : result?.text ?? '';
          if (String(text).trim().length === 0) {
            finish('', 'No speech was heard in the recording. Try again, or type the question.');
            return;
          }
          finish(text);
        } catch (error) {
          finish('', error?.message || 'Could not turn the recording into text. Try again, or type the question.');
        }
      };
      recorder.start(250);
      timer = window.setTimeout(() => {
        if (recorder && recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            /* already stopping */
          }
        }
      }, Math.max(5000, maxMs));
    } catch (error) {
      releaseStream();
      finish('', microphoneErrorMessage(error));
    }
  };
  begin();

  return {
    get recording() {
      return Boolean(recorder && recorder.state !== 'inactive');
    },
    stop() {
      if (finished) return;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          /* already stopping */
        }
        return;
      }
      if (!recorder) {
        aborted = true;
        clearTimer();
        finish('');
      }
    },
    abort() {
      aborted = true;
      clearTimer();
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          /* already stopping */
        }
      } else if (!finished) {
        releaseStream();
        finish('');
      }
    },
  };
}

/**
 * Which language the recognizer should listen in.
 *
 * The recogniser is not the same as language detection: an English recogniser
 * hearing Bangla writes down English-sounding nonsense, and the tutor then
 * answers that nonsense - in English, because that is what it was given. So the
 * language select set beside Speak is the default, and anything that clearly
 * shows what the student will speak overrides it: their own typed words in the
 * box, and the language of the last answer. The text they dictated is what the
 * server reads, so "speak Bangla, answer in Bangla" holds for voice and typing
 * alike.
 *
 * @returns {'bn-BD'|'en-US'}
 */
export function preferredSpeechLanguage({ chosen, draft, lastAnswer, appLanguage } = {}) {
  const options = VOICE_LANGUAGE_OPTIONS.map((option) => option.id);
  const draftText = String(draft ?? '').trim();
  const isBangla = (value) => speechLanguageFor(value) === 'bn-BD';

  // Typed words are the strongest signal: the student is already writing in
  // that language and is about to speak in it.
  if (draftText.length >= 2) return isBangla(draftText) || looksLikeBanglish(draftText) ? 'bn-BD' : 'en-US';
  const answer = String(lastAnswer ?? '').trim();
  if (answer.length >= 2) return isBangla(answer) ? 'bn-BD' : 'en-US';
  if (options.includes(chosen)) return chosen;
  return appLanguage === 'bn' ? 'bn-BD' : defaultVoiceLanguage();
}

/**
 * Start dictation.
 *
 * Returns a controller so the caller can stop it, or null when the browser
 * cannot listen. `onEnd` always fires with whatever was heard so the composer
 * can show a transcript for the learner to review before sending it.
 *
 * When the browser's recognizer is missing, its speech service fails, or it
 * ends with no result and no error, and the caller supplied `transcribe`, the
 * microphone recording is sent to the server instead. The same controller then
 * stops the recorder and `onEnd` fires with the server transcript.
 */
export function startDictation({
  language = 'en-US',
  onInterim,
  onFinal,
  onError,
  onEnd,
  transcribe,
  onTranscribing,
} = {}) {
  const canFallback = typeof transcribe === 'function' && audioRecordingSupported();
  const beginRecorder = () =>
    startRecorderDictation({ language, transcribe, onFinal, onError, onEnd, onTranscribing });
  const Recognition = getSpeechRecognition();
  if (!Recognition) {
    if (!canFallback) {
      onError?.('Voice input is not available in this browser.');
      return null;
    }
    const recorder = beginRecorder();
    return {
      started: true,
      aborted: false,
      get recording() {
        return recorder.recording;
      },
      stop: () => recorder.stop(),
      abort: () => recorder.abort(),
    };
  }

  const recognition = new Recognition();
  recognition.lang = language;
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 3;

  let finalText = '';
  let failed = false;
  let watchdog = null;
  let fallbackStarted = false;
  let stoppedByUser = false;
  let aborted = false;
  let recorderController = null;

  const clearWatchdog = () => {
    if (watchdog !== null) {
      window.clearTimeout(watchdog);
      watchdog = null;
    }
  };

  const switchToRecorder = () => {
    if (!canFallback || fallbackStarted || aborted) return;
    fallbackStarted = true;
    clearWatchdog();
    try {
      recognition.abort();
    } catch {
      /* the recognizer already stopped */
    }
    recorderController = beginRecorder();
  };

  const controller = canFallback
    ? {
        get started() {
          return Boolean(recognition.started);
        },
        get aborted() {
          return aborted;
        },
        get recording() {
          return Boolean(recorderController?.recording);
        },
        stop() {
          if (recorderController) {
            recorderController.stop();
            return;
          }
          stoppedByUser = true;
          try {
            recognition.stop();
          } catch {
            /* the recognizer already stopped */
          }
        },
        abort() {
          aborted = true;
          clearWatchdog();
          if (recorderController) {
            recorderController.abort();
            return;
          }
          try {
            recognition.abort();
          } catch {
            /* the recognizer already stopped */
          }
        },
      }
    : null;

  recognition.onresult = (event) => {
    // Something was heard, so the no-speech watchdog is no longer needed.
    clearWatchdog();
    let interim = '';
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      // The browser can return a few guesses for one phrase. Pick the one it
      // is most confident about; when no confidence is reported, keep the first.
      const alternatives = Array.from(result ?? []);
      const best = alternatives.reduce(
        (chosen, option) =>
          Number(option?.confidence ?? 0) > Number(chosen?.confidence ?? 0) ? option : chosen,
        alternatives[0],
      );
      const transcript = best?.transcript ?? result?.[0]?.transcript ?? '';
      if (result.isFinal) finalText += `${transcript} `;
      else interim += transcript;
    }
    if (interim) onInterim?.(`${finalText}${interim}`.trim());
    else if (finalText.trim()) onInterim?.(finalText.trim());
  };

  recognition.onerror = (event) => {
    if (fallbackStarted || aborted) return;
    // A broken browser speech service is exactly when the server fallback helps.
    if (canFallback && ['network', 'service-not-allowed', 'language-not-supported'].includes(event.error)) {
      switchToRecorder();
      return;
    }
    failed = true;
    const messages = {
      'not-allowed': 'Microphone access was blocked. Allow it in the browser and try again.',
      'service-not-allowed': 'This browser blocked speech recognition. Type the question instead.',
      'no-speech': 'No speech was heard. Tap Speak and try again.',
      'audio-capture': 'No microphone was found.',
      network: 'Speech recognition needs a network connection.',
      'language-not-supported': 'This browser does not support speech recognition for the selected language.',
      aborted: '',
    };
    const message = messages[event.error] ?? 'Voice input failed. Please try again.';
    if (message) onError?.(message);
  };

  // Nothing heard within the limit: stop listening and say why.
  watchdog = window.setTimeout(() => {
    if (failed || fallbackStarted || aborted) return;
    if (canFallback) {
      // The recognizer never answered. Record instead so speaking again works.
      switchToRecorder();
      return;
    }
    failed = true;
    onError?.('No speech was heard in time. Tap Speak and try again, or type the question.');
    try {
      recognition.abort();
    } catch {
      /* the recognizer already stopped */
    }
  }, NO_SPEECH_TIMEOUT_MS);

  recognition.onend = () => {
    clearWatchdog();
    if (fallbackStarted) return;
    const text = finalText.trim();
    // A recognizer that ends with neither words nor an error (some Chrome
    // builds do this when their speech service cannot be reached) gets one
    // recording attempt before the student is told nothing was heard.
    if (!text && !failed && !stoppedByUser && !aborted && canFallback) {
      switchToRecorder();
      return;
    }
    if (text) onFinal?.(text);
    // A failed attempt keeps whatever was typed and does not auto-send.
    onEnd?.(failed ? '' : text);
  };

  try {
    recognition.start();
  } catch {
    clearWatchdog();
    if (canFallback) {
      switchToRecorder();
    } else {
      onError?.('Voice input could not start. Try again.');
      return null;
    }
  }
  return controller ?? recognition;
}

/**
 * Speak an answer, chunk by chunk.
 *
 * Returns false when speech synthesis is unavailable or there is nothing to
 * say, so a caller can leave its "speaking" indicator off.
 */
export function speakText(
  text,
  { lang, onEnd, onError, onVoiceMissing, rate = 1, voiceWaitMs = VOICE_WAIT_MS } = {},
) {
  if (!speechSynthesisSupported()) return false;
  const spoken = plainTextForSpeech(text);
  const chunks = splitForSpeech(spoken);
  if (chunks.length === 0) return false;

  const synth = window.speechSynthesis;
  // Every press and every Stop starts a new session, so a voice that turns up
  // late for an old answer can never start talking over the new one.
  speechSession += 1;
  const session = speechSession;
  const alive = () => speechSession === session;
  try {
    synth.cancel();
  } catch {
    /* nothing was playing */
  }

  const language = lang && lang !== 'auto' ? lang : speechLanguageFor(spoken);

  let poll = null;
  let onVoices = null;
  const stopWaiting = () => {
    if (poll !== null) {
      window.clearInterval(poll);
      poll = null;
    }
    if (onVoices) {
      try {
        synth.removeEventListener?.('voiceschanged', onVoices);
      } catch {
        /* older browsers have no removeEventListener here */
      }
      onVoices = null;
    }
  };

  const speakFrom = (voice) => {
    let index = 0;
    const speakNext = () => {
      if (!alive()) return;
      if (index >= chunks.length) {
        onEnd?.();
        return;
      }
      const utterance = new window.SpeechSynthesisUtterance(chunks[index]);
      index += 1;
      utterance.lang = voice.lang || language;
      utterance.rate = rate;
      utterance.voice = voice;
      utterance.onend = speakNext;
      utterance.onerror = (event) => {
        // "interrupted" is the normal result of the student pressing Stop.
        if (event.error === 'interrupted' || event.error === 'canceled') return;
        onError?.(event.error ?? 'speech_failed');
      };
      synth.speak(utterance);
    };

    // Chrome can drop an utterance queued in the same tick as cancel(); one
    // macrotask is enough to make the first chunk reliably audible.
    window.setTimeout(speakNext, 40);
  };

  // True once speaking has started; false while this language still has no voice.
  const begin = () => {
    if (!alive()) {
      stopWaiting();
      return true;
    }
    const voice = findVoice(listVoices(), language);
    if (!voice) return false;
    stopWaiting();
    speakFrom(voice);
    return true;
  };

  if (begin()) return true;

  // No voice yet. The list is empty until the browser has loaded it, and the
  // free Bangla voices a Windows browser can offer (Edge's online ones) always
  // arrive after the page - reporting "missing" on one look refused speech that
  // would have worked a moment later. Wait for the list, then say so.
  const giveUp = () => {
    stopWaiting();
    if (!alive()) return;
    // No voice in this language is a refusal, not a reason to use the default
    // one: an English voice reading Bangla script produces nonsense syllables.
    onVoiceMissing?.(language);
    onEnd?.();
  };

  onVoices = begin;
  try {
    synth.addEventListener?.('voiceschanged', onVoices);
  } catch {
    /* fall through to the polling below */
  }
  if (voiceWaitMs <= 0) {
    giveUp();
    return true;
  }
  const startedAt = Date.now();
  poll = window.setInterval(() => {
    if (!alive()) {
      stopWaiting();
      return;
    }
    if (begin()) return;
    if (Date.now() - startedAt >= voiceWaitMs) giveUp();
  }, VOICE_POLL_MS);
  return true;
}

export function stopSpeaking() {
  // Ending the session first stops a waiting poll from starting the next chunk.
  speechSession += 1;
  speechPaused = false;
  if (!speechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* nothing was playing */
  }
}

/** Pause the current read-aloud. Returns false if nothing is playing. */
export function pauseSpeaking() {
  if (!speechSynthesisSupported() || !window.speechSynthesis.speaking) return false;
  try {
    window.speechSynthesis.pause();
    speechPaused = true;
    return true;
  } catch {
    return false;
  }
}

/** Resume a paused read-aloud. Returns false if it was not paused. */
export function resumeSpeaking() {
  if (!speechSynthesisSupported() || !speechPaused) return false;
  try {
    window.speechSynthesis.resume();
    speechPaused = false;
    return true;
  } catch {
    return false;
  }
}

export default {
  preferredSpeechLanguage,
  requestMicrophoneAccess,
  startDictation,
  speakText,
  stopSpeaking,
  pauseSpeaking,
  resumeSpeaking,
};
