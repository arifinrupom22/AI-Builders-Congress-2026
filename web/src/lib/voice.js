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
 * Nothing here talks to the LearnSphere server; the Web Speech API is provided
 * by the browser itself, so no audio ever leaves this machine through the app's
 * own backend.
 */

const MAX_UTTERANCE_CHARS = 220;

/** The recognition constructor, or null where the browser has none. */
export function getSpeechRecognition() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}

export function speechRecognitionSupported() {
  return Boolean(getSpeechRecognition());
}

export function speechSynthesisSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function'
  );
}

export const VOICE_LANGUAGE_OPTIONS = [
  { id: 'bn-BD', label: 'বাংলা' },
  { id: 'en-US', label: 'English' },
];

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
  const list = Array.isArray(voices) ? voices : [];
  const wanted = String(language ?? '').toLowerCase();
  if (!wanted) return null;
  const exact = list.find((voice) => String(voice?.lang ?? '').toLowerCase() === wanted);
  if (exact) return exact;
  const prefix = wanted.slice(0, 2);
  return list.find((voice) => String(voice?.lang ?? '').toLowerCase().startsWith(prefix)) ?? null;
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
 * Start dictation.
 *
 * Returns the recognizer so the caller can stop it, or null when the browser
 * cannot listen. `onEnd` always fires, with whatever was heard - that is what
 * lets the composer send a spoken question without a second tap.
 */
export function startDictation({ language = 'en-US', onInterim, onFinal, onError, onEnd } = {}) {
  const Recognition = getSpeechRecognition();
  if (!Recognition) {
    onError?.('Voice input is not available in this browser.');
    return null;
  }

  const recognition = new Recognition();
  recognition.lang = language;
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finalText = '';
  let failed = false;

  recognition.onresult = (event) => {
    let interim = '';
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result?.[0]?.transcript ?? '';
      if (result.isFinal) finalText += `${transcript} `;
      else interim += transcript;
    }
    if (interim) onInterim?.(`${finalText}${interim}`.trim());
    else if (finalText.trim()) onInterim?.(finalText.trim());
  };

  recognition.onerror = (event) => {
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

  recognition.onend = () => {
    const text = finalText.trim();
    if (text) onFinal?.(text);
    // A failed attempt keeps whatever was typed and does not auto-send.
    onEnd?.(failed ? '' : text);
  };

  try {
    recognition.start();
  } catch {
    onError?.('Voice input could not start. Try again.');
    return null;
  }
  return recognition;
}

/**
 * Speak an answer, chunk by chunk.
 *
 * Returns false when speech synthesis is unavailable or there is nothing to
 * say, so a caller can leave its "speaking" indicator off.
 */
export function speakText(text, { lang, onEnd, onError, onVoiceMissing, rate = 1 } = {}) {
  if (!speechSynthesisSupported()) return false;
  const spoken = plainTextForSpeech(text);
  const chunks = splitForSpeech(spoken);
  if (chunks.length === 0) return false;

  const synth = window.speechSynthesis;
  synth.cancel();

  const language = lang && lang !== 'auto' ? lang : speechLanguageFor(spoken);

  const begin = (voices) => {
    const voice = findVoice(voices, language);
    // No voice in this language is a refusal, not a reason to use the default
    // one: an English voice reading Bangla script produces nonsense syllables.
    if (!voice) {
      onVoiceMissing?.(language);
      onEnd?.();
      return;
    }

    let index = 0;
    const speakNext = () => {
      if (index >= chunks.length) {
        onEnd?.();
        return;
      }
      const utterance = new window.SpeechSynthesisUtterance(chunks[index]);
      index += 1;
      utterance.lang = language;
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

  // Chrome returns an empty list until its voice list has loaded, and a voice
  // decision made against an empty list is always "missing". Wait for the
  // event, with a short timeout so a browser that never fires it still speaks.
  const ready = synth.getVoices?.() ?? [];
  if (ready.length > 0) {
    begin(ready);
    return true;
  }

  let settled = false;
  const start = () => {
    if (settled) return;
    settled = true;
    try {
      synth.removeEventListener?.('voiceschanged', start);
    } catch {
      /* older browsers have no removeEventListener here */
    }
    begin(synth.getVoices?.() ?? []);
  };
  try {
    synth.addEventListener?.('voiceschanged', start);
  } catch {
    /* fall through to the timeout below */
  }
  window.setTimeout(start, 1200);
  return true;
}

export function stopSpeaking() {
  if (!speechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* nothing was playing */
  }
}

export default { startDictation, speakText, stopSpeaking };
