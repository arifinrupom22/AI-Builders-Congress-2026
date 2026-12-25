/**
 * Speech-to-text fallback for voice input.
 *
 * Browser speech recognition is not reliable everywhere: Chrome can end with no
 * result when its speech service is unreachable, and some browsers have none.
 * The browser then records the question and sends it here. Gemini's audio input
 * transcribes Bangla and English accurately and is preferred; Groq Whisper is
 * the fallback. Audio is forwarded only for transcription and is never stored
 * or logged.
 */
import config from '../config.js';

export class VoiceTranscriptionError extends Error {
  constructor(message, { status = 502, code = 'voice_transcription_failed', attempts = [] } = {}) {
    super(message);
    this.name = 'VoiceTranscriptionError';
    this.status = status;
    this.code = code;
    this.attempts = attempts;
  }
}

const MIME_ALIASES = {
  'audio/webm': 'audio/webm',
  'video/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'application/ogg': 'audio/ogg',
  'audio/mp4': 'audio/mp4',
  'video/mp4': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/aac': 'audio/aac',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mpeg': 'audio/mpeg',
  'audio/mp3': 'audio/mpeg',
  'audio/flac': 'audio/flac',
  'audio/x-flac': 'audio/flac',
};

/** Map a recorder MIME type onto one the speech services accept, or null. */
export function audioMimeType(mimetype) {
  const base = String(mimetype ?? '').split(';')[0].trim().toLowerCase();
  return MIME_ALIASES[base] ?? null;
}

/** Short language code for the providers, or '' to let them detect it. */
export function languageHint(language) {
  const raw = String(language ?? '').trim().toLowerCase();
  if (raw === 'bn' || raw.startsWith('bn-') || raw === 'bangla' || raw === 'bengali') return 'bn';
  if (raw === 'en' || raw.startsWith('en-') || raw === 'english') return 'en';
  return '';
}

const LANGUAGE_NAMES = { bn: 'Bangla (Bengali)', en: 'English' };

function cleanTranscript(text) {
  let value = String(text ?? '').replace(/\r/g, '').trim();
  value = value.replace(/^(?:transcript|transcription|question)\s*:\s*/i, '').trim();
  for (let i = 0; i < 2; i += 1) {
    const unwrapped = value
      .replace(/^["'`“”‘’]+/, '')
      .replace(/["'`“”‘’]+$/, '')
      .trim();
    if (unwrapped === value) break;
    value = unwrapped;
  }
  return value.replace(/\s+/g, ' ').trim();
}

const GEMINI_PROMPT = (language) => {
  const spoken = language ? `The speaker is speaking ${LANGUAGE_NAMES[language]}.` : 'The speaker is speaking Bangla or English.';
  return `${spoken} Transcribe the student's question in this audio exactly as spoken, in its own script. Keep English technical words as they were said. Return only the question text, with no quotes, labels, or explanation.`;
};

async function transcribeWithGemini({ slot, buffer, mime, language, fetchImpl, timeoutMs }) {
  const base = String(slot.baseUrl).replace(/\/+$/, '').replace(/\/openai$/, '');
  const url = `${base}/models/${encodeURIComponent(slot.model)}:generateContent?key=${encodeURIComponent(slot.apiKey)}`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: GEMINI_PROMPT(language) },
            { inline_data: { mime_type: mime, data: buffer.toString('base64') } },
          ],
        },
      ],
      generationConfig: { temperature: 0 },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const error = new Error(`Gemini transcription returned ${response.status}.`);
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }
  const data = await response.json().catch(() => null);
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((part) => part && !part.thought && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ');
  const cleaned = cleanTranscript(text);
  if (!cleaned) {
    const error = new Error('Gemini transcription returned no text.');
    error.status = 502;
    throw error;
  }
  return cleaned;
}

const EXTENSION_FOR_MIME = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/flac': 'flac',
};

async function transcribeWithGroq({ slot, buffer, mime, language, fetchImpl, timeoutMs, whisperModel }) {
  const form = new FormData();
  form.append(
    'file',
    new Blob([buffer], { type: mime }),
    `question.${EXTENSION_FOR_MIME[mime] ?? 'webm'}`,
  );
  form.append('model', whisperModel);
  form.append('response_format', 'json');
  if (language) form.append('language', language);
  const url = `${String(slot.baseUrl).replace(/\/+$/, '')}/audio/transcriptions`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${slot.apiKey}` },
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const error = new Error(`Groq transcription returned ${response.status}.`);
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }
  const data = await response.json().catch(() => null);
  const cleaned = cleanTranscript(data?.text);
  if (!cleaned) {
    const error = new Error('Groq transcription returned no text.');
    error.status = 502;
    throw error;
  }
  return cleaned;
}

/** Gemini slots first for reliable Bangla, then Groq Whisper, in config order. */
export function transcriptionSlots(aiConfig) {
  // AI off is offline demo mode: no provider calls, including transcription.
  if (!aiConfig?.configured) return [];
  const all = [aiConfig, ...(aiConfig.fallbacks ?? [])].filter(
    (slot) => slot?.configured && slot.apiKey && slot.baseUrl,
  );
  return [
    ...all.filter((slot) => slot.providerId === 'gemini'),
    ...all.filter((slot) => slot.providerId === 'groq'),
  ];
}

export async function transcribeVoice({
  aiConfig = config.ai,
  audio,
  language = '',
  fetchImpl = fetch,
  timeoutMs = config.voice?.timeoutMs ?? 30000,
  whisperModel = config.voice?.whisperModel ?? 'whisper-large-v3-turbo',
} = {}) {
  const slots = transcriptionSlots(aiConfig);
  if (slots.length === 0) {
    throw new VoiceTranscriptionError(
      'Voice-to-text is not configured on this server. Type the question instead.',
      { status: 503, code: 'voice_unavailable' },
    );
  }
  const attempts = [];
  for (const slot of slots) {
    try {
      const text =
        slot.providerId === 'gemini'
          ? await transcribeWithGemini({
              slot,
              buffer: audio.buffer,
              mime: audio.mime,
              language,
              fetchImpl,
              timeoutMs,
            })
          : await transcribeWithGroq({
              slot,
              buffer: audio.buffer,
              mime: audio.mime,
              language,
              fetchImpl,
              timeoutMs,
              whisperModel,
            });
      return { text, provider: slot.providerId };
    } catch (error) {
      attempts.push({ provider: slot.providerId, status: error?.status ?? 502 });
    }
  }
  const rateLimited = attempts.length > 0 && attempts.every((attempt) => attempt.status === 429);
  throw new VoiceTranscriptionError(
    rateLimited
      ? 'The speech-to-text service is busy right now. Wait a moment and try again, or type the question.'
      : 'The speech-to-text service did not answer. Try again, or type the question instead.',
    {
      status: rateLimited ? 429 : 502,
      code: 'voice_transcription_failed',
      attempts,
    },
  );
}

export default transcribeVoice;
