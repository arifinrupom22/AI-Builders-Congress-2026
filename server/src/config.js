/**
 * LearnSphere AI - server configuration.
 *
 * Reads the repo-root `.env` (if present) and normalises everything into one
 * frozen object. Nothing in here is ever sent to the browser: `publicConfig()`
 * is the only sanctioned way to expose config to the client, and it whitelists
 * fields. In particular the API key is NEVER included.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import dotenv from 'dotenv';
import {
  resolveUploadCapacity,
  containerMemoryLimitBytes,
  clampToHardMax,
  HARD_MAX_UPLOAD_BYTES,
} from './uploadCapacity.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname, '..');
export const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

// Load the root .env only (never a .env inside web/, so a stray frontend env
// file can never leak into the server process).
const envFile = path.join(PROJECT_ROOT, '.env');
if (fs.existsSync(envFile)) {
  dotenv.config({ path: envFile, quiet: true });
}

/**
 * Environment values that were set but rejected, so startup can report them
 * instead of silently substituting a different number.
 */
const rejected = [];

function num(name, fallback, { min = -Infinity, max = Infinity } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;

  const parsed = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed)) {
    rejected.push(`${name}=${raw} (not a number) - using ${fallback}`);
    return fallback;
  }

  // Out-of-range values fall back to the documented default rather than being
  // clamped. Clamping is actively harmful here: a shell that exports PORT=0
  // (the usual "pick any free port" convention) would be clamped up to 1, so
  // the server would try to bind a privileged port instead of 8787 and appear
  // to start while being unreachable.
  if (parsed < min || parsed > max) {
    rejected.push(`${name}=${raw} (outside ${min}..${max}) - using ${fallback}`);
    return fallback;
  }

  return parsed;
}

function str(name, fallback = '') {
  const raw = process.env[name];
  return raw === undefined || raw === null ? fallback : String(raw).trim();
}

export const PROVIDER_IDS = ['none', 'groq', 'gemini', 'openrouter', 'mistral', 'cloudflare', 'custom'];

/** Default base URLs + models for every supported OpenAI-compatible provider. */
export const PROVIDER_PRESETS = {
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-120b',
    trainsOnData: false,
    keyUrl: 'https://console.groq.com/keys',
    privacy: 'Groq states it does not train models on your inputs or outputs.',
  },
  gemini: {
    label: 'Google AI Studio (Gemini)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    // gemini-2.5-flash now returns 404 for newly created keys; the preview
    // alias is the one that answers with current AI Studio keys.
    defaultModel: 'gemini-3-flash-preview',
    trainsOnData: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    privacy:
      'WARNING: Google may use free-tier prompts and responses to improve its products. Ask before uploading private material.',
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/free',
    // null == depends on whichever upstream model the router picks.
    trainsOnData: null,
    keyUrl: 'https://openrouter.ai/keys',
    privacy: 'Data handling depends on whichever upstream model the router selects.',
  },
  mistral: {
    label: 'Mistral La Plateforme',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    trainsOnData: true,
    keyUrl: 'https://console.mistral.ai/',
    privacy: 'WARNING: Mistral may train on Free-mode inputs unless you opt out in the Admin panel.',
  },
  cloudflare: {
    label: 'Cloudflare Workers AI',
    baseUrlTemplate: 'https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1',
    defaultModel: '@cf/meta/llama-3.1-8b-instruct',
    trainsOnData: false,
    keyUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    privacy: 'Cloudflare states it does not train models on customer content.',
  },
  custom: {
    label: 'Custom OpenAI-compatible endpoint',
    baseUrl: '',
    defaultModel: '',
    trainsOnData: null,
    keyUrl: '',
    privacy: 'Unknown - you are responsible for the privacy policy of your own endpoint.',
  },
};

function resolveAi() {
  const requested = (str('LEARNSPHERE_AI_PROVIDER', 'none') || 'none').toLowerCase();
  const providerId = PROVIDER_IDS.includes(requested) ? requested : 'none';
  const preset = providerId === 'none' ? null : PROVIDER_PRESETS[providerId];

  const accountId = str('CF_ACCOUNT_ID');
  let baseUrl = str('LEARNSPHERE_AI_BASE_URL');
  if (!baseUrl && preset?.baseUrlTemplate && accountId) {
    baseUrl = preset.baseUrlTemplate.replace('{accountId}', accountId);
  }
  if (!baseUrl) baseUrl = preset?.baseUrl ?? '';
  baseUrl = baseUrl.replace(/\/+$/, '');

  const model = str('LEARNSPHERE_AI_MODEL') || preset?.defaultModel || '';
  const apiKey = str('LEARNSPHERE_AI_API_KEY');

  // A provider is only "configured" when we truly have everything needed to
  // call it. We never pretend a half-configured provider works.
  const missing = [];
  if (providerId !== 'none' && !apiKey) missing.push('LEARNSPHERE_AI_API_KEY');
  if (providerId !== 'none' && !baseUrl) missing.push('LEARNSPHERE_AI_BASE_URL');
  if (providerId === 'cloudflare' && !accountId && !str('LEARNSPHERE_AI_BASE_URL')) missing.push('CF_ACCOUNT_ID');

  const timeoutMs = num('AI_TIMEOUT_MS', 45000, { min: 3000, max: 180000 });

  return {
    providerId,
    label: preset?.label ?? 'Offline demo mode',
    privacy: preset?.privacy ?? 'No document text leaves this machine.',
    providerTrainsOnData: preset?.trainsOnData ?? null,
    baseUrl,
    apiKey,
    model,
    configured: providerId !== 'none' && missing.length === 0,
    missing,
    timeoutMs,
    // Extra providers tried in order when the primary fails. A free tier that
    // rate-limits (or a key that runs out mid-demo) must not take the app down.
    fallbacks: resolveFallbackProviders(timeoutMs, rejected),
  };
}

/**
 * Additional providers, configured with numbered slots:
 *
 *   LEARNSPHERE_AI_FALLBACK1_PROVIDER=gemini
 *   LEARNSPHERE_AI_FALLBACK1_API_KEY=...
 *   LEARNSPHERE_AI_FALLBACK1_MODEL=gemini-2.5-flash    (optional)
 *   LEARNSPHERE_AI_FALLBACK1_BASE_URL=...              (optional)
 *
 * Up to three slots, so two spare Gemini keys can back up a Groq primary. A
 * slot that is only half filled is skipped and named in the config warnings
 * rather than silently pretending to be available.
 */
const FALLBACK_SLOTS = [1, 2, 3];

function resolveFallbackProviders(timeoutMs, rejected) {
  const providers = [];
  const seen = new Set();
  for (const slot of FALLBACK_SLOTS) {
    const prefix = `LEARNSPHERE_AI_FALLBACK${slot}`;
    const requested = (str(`${prefix}_PROVIDER`) || '').toLowerCase();
    if (!requested) continue;
    if (!PROVIDER_IDS.includes(requested) || requested === 'none') {
      rejected.push(`${prefix}_PROVIDER=${requested} (unknown provider) - slot skipped`);
      continue;
    }
    const preset = PROVIDER_PRESETS[requested];
    const accountId = str('CF_ACCOUNT_ID');
    let baseUrl = str(`${prefix}_BASE_URL`) || str('LEARNSPHERE_AI_BASE_URL');
    if (!baseUrl && preset?.baseUrlTemplate && accountId) {
      baseUrl = preset.baseUrlTemplate.replace('{accountId}', accountId);
    }
    if (!baseUrl) baseUrl = preset?.baseUrl ?? '';
    baseUrl = baseUrl.replace(/\/+$/, '');
    const model = str(`${prefix}_MODEL`) || preset?.defaultModel || '';
    const apiKey = str(`${prefix}_API_KEY`) || str('LEARNSPHERE_AI_API_KEY');

    const missing = [];
    if (!apiKey) missing.push(`${prefix}_API_KEY`);
    if (!baseUrl) missing.push(`${prefix}_BASE_URL`);
    if (missing.length > 0) {
      rejected.push(`${prefix}_PROVIDER=${requested} (incomplete: ${missing.join(', ')}) - slot skipped`);
      continue;
    }
    // One key per provider id: two Gemini slots holding the same key would just
    // repeat the same rate limit, so the duplicate is dropped.
    const key = `${requested}:${apiKey}`;
    if (seen.has(key)) continue;
    seen.add(key);

    providers.push({
      slot,
      providerId: requested,
      label: preset.label,
      privacy: preset.privacy,
      providerTrainsOnData: preset.trainsOnData,
      baseUrl,
      apiKey,
      model,
      configured: true,
      missing: [],
      timeoutMs,
    });
  }
  return providers;
}

const ai = resolveAi();

/**
 * A Gemini key already configured for a model can also write embeddings. The
 * first Gemini slot wins; an explicit embeddings key overrides it.
 */
function geminiKeyFromAi(aiConfig) {
  const slots = [aiConfig, ...(aiConfig.fallbacks ?? [])];
  return slots.find((slot) => slot?.providerId === 'gemini' && slot.apiKey)?.apiKey ?? '';
}

/**
 * Optional semantic retrieval. Off means BM25 only, which is a complete,
 * working product; on adds Gemini vectors as a second signal. A key is never
 * required, and a missing one disables the feature instead of failing.
 */
const embeddingsKey = str('LEARNSPHERE_EMBEDDINGS_API_KEY') || geminiKeyFromAi(ai);
const embeddingsWanted = (str('LEARNSPHERE_EMBEDDINGS') || 'on').toLowerCase() !== 'off';
const minSimilarityRaw = Number.parseFloat(str('LEARNSPHERE_EMBEDDINGS_MIN_SIMILARITY', '0.65'));
const embeddings = Object.freeze({
  enabled: embeddingsWanted && Boolean(embeddingsKey),
  apiKey: embeddingsKey,
  model: str('LEARNSPHERE_EMBEDDINGS_MODEL') || 'gemini-embedding-001',
  baseUrl: str('LEARNSPHERE_EMBEDDINGS_BASE_URL') || 'https://generativelanguage.googleapis.com/v1beta',
  dimensions: num('LEARNSPHERE_EMBEDDINGS_DIMENSIONS', 768, { min: 128, max: 3072 }),
  // Calibrated on 2026-12-12 against gemini-embedding-001 with English, Bangla
  // and Banglish questions: a relevant passage scored 0.70-0.77 and an
  // unrelated one 0.43-0.57. 0.65 sits in that gap. Still a gate, not a
  // promise: keyword evidence remains the primary signal.
  minSimilarity: Number.isFinite(minSimilarityRaw) ? Math.min(1, Math.max(0.5, minSimilarityRaw)) : 0.65,
  timeoutMs: num('LEARNSPHERE_EMBEDDINGS_TIMEOUT_MS', 15000, { min: 3000, max: 60000 }),
});

const envName = str('NODE_ENV', 'development') || 'development';

/**
 * Identity mode.
 *
 * 'required' is the only safe choice for a public deployment, so production
 * defaults to it. Development and the test suite keep the profile-based local
 * mode, which is what makes `npm run dev` work with no setup at all.
 */
const AUTH_MODES = ['local', 'required'];
// An empty value (the template ships `AUTH_MODE=`) means "use the default",
// which is `required` in production and `local` everywhere else.
const authModeDefault = envName === 'production' ? 'required' : 'local';
const requestedAuthMode = (str('AUTH_MODE') || authModeDefault).toLowerCase();
if (!AUTH_MODES.includes(requestedAuthMode)) {
  rejected.push(`AUTH_MODE=${requestedAuthMode} (unknown) - using local`);
}
const authMode = AUTH_MODES.includes(requestedAuthMode) ? requestedAuthMode : 'local';

/**
 * Number of reverse-proxy hops to trust for `req.ip` (and therefore for rate
 * limiting). Only a hop count is accepted: `true`/an arbitrary header cannot be
 * configured, because trusting a client-supplied X-Forwarded-For would let any
 * caller mint a fresh identity for every request. 0 disables it.
 */
const trustProxyRaw = (str('TRUST_PROXY') || '0').toLowerCase();
const parsedTrustProxy = trustProxyRaw === 'false' ? 0 : Number.parseInt(trustProxyRaw, 10);
const trustProxy = Number.isFinite(parsedTrustProxy) ? Math.max(0, Math.min(5, parsedTrustProxy)) : 0;
if (trustProxyRaw !== '0' && !Number.isFinite(parsedTrustProxy)) {
  rejected.push(`TRUST_PROXY=${trustProxyRaw} (not a hop count) - using 0`);
}

/**
 * Firebase identity. Only the project id is needed to verify an ID token: the
 * signing certificates are fetched from Google and cached. The service-account
 * fields are kept for completeness and are never sent to the browser.
 */
const firebase = Object.freeze({
  projectId: str('FIREBASE_PROJECT_ID'),
  clientEmail: str('FIREBASE_CLIENT_EMAIL'),
  privateKey: str('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n'),
  configured: Boolean(str('FIREBASE_PROJECT_ID')),
});

/**
 * Supabase data store. Both values must be present; a half-configured pair is
 * treated as "not configured" and reported in the startup warnings so a typo
 * cannot silently keep writing to local disk.
 */
const supabaseUrl = str('SUPABASE_URL');
const supabaseKey = str('SUPABASE_SERVICE_ROLE_KEY');
const supabaseConfigured = Boolean(supabaseUrl && supabaseKey);
if ((supabaseUrl && !supabaseKey) || (!supabaseUrl && supabaseKey)) {
  rejected.push('SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY (only one of the pair is set) - using the local JSON store');
}
const supabase = Object.freeze({
  url: supabaseUrl,
  serviceRoleKey: supabaseKey,
  storageBucket: str('SUPABASE_STORAGE_BUCKET') || 'materials',
  configured: supabaseConfigured,
});

/**
 * Where figure crops may be written.
 *
 *  - `object`: Supabase Storage is configured, so the bytes survive a restart.
 *  - `disk`: the local JSON driver on a development machine. NOT durable on an
 *    ephemeral deployment, so production refuses it unless the operator says
 *    `FIGURES_EPHEMERAL_STORAGE=on` after reading the warning.
 *  - `none`: neither is available. Figures are still listed with their page
 *    number; their image is simply not stored. This is the safe answer, not a
 *    silent fallback to a disk that will be wiped.
 */
const figuresEphemeralAllowed =
  envName !== 'production' || (str('FIGURES_EPHEMERAL_STORAGE') || '').toLowerCase() === 'on';
const figureStorageMode = supabaseConfigured ? 'object' : figuresEphemeralAllowed ? 'disk' : 'none';
if (!supabaseConfigured && envName === 'production') {
  rejected.push(
    figureStorageMode === 'none'
      ? 'SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY (not set) - figure images will not be stored; set both to keep them'
      : 'FIGURES_EPHEMERAL_STORAGE=on - figure images are written to an ephemeral disk and can be lost on restart',
  );
}

/**
 * Figure understanding. Gemini is the only configured slot that is assumed to
 * accept an inline image, so the feature stays off (honestly reported) when no
 * Gemini key exists. It never sends an image to a text-only provider.
 */
const visionSlot = [ai, ...(ai.fallbacks ?? [])].find(
  (slot) => slot?.providerId === 'gemini' && slot.apiKey && slot.baseUrl,
);
const visionWanted = (str('VISION') || 'on').toLowerCase() !== 'off';
const vision = Object.freeze({
  enabled: visionWanted && Boolean(visionSlot),
  stage: 2,
  provider: visionSlot ? 'gemini' : null,
  model: str('LEARNSPHERE_VISION_MODEL') || visionSlot?.model || 'gemini-2.5-flash',
  maxFigures: num('VISION_MAX_FIGURES', 6, { min: 1, max: 40 }),
  timeoutMs: num('VISION_TIMEOUT_MS', 30000, { min: 5000, max: 120000 }),
});

/**
 * Server-side speech-to-text fallback. Used only when the browser's own speech
 * recognition is missing or fails. Gemini is preferred for Bangla, Groq
 * Whisper is the fallback. Audio is held in memory and never stored.
 */
const voice = Object.freeze({
  maxBytes: 8 * 1024 * 1024,
  timeoutMs: num('VOICE_TIMEOUT_MS', 30000, { min: 5000, max: 90000 }),
  whisperModel: str('LEARNSPHERE_WHISPER_MODEL') || 'whisper-large-v3-turbo',
});

// 50 MB is the product ceiling for this deployment (a 512 MB Render instance).
// A larger MAX_UPLOAD_MB is clamped and named in the startup warnings rather
// than advertised: an upload above this size cannot be parsed reliably here.
const requestedUploadMb = num('MAX_UPLOAD_MB', 50, { min: 1, max: 500 });
const configuredMaxUploadBytes = clampToHardMax(requestedUploadMb * 1024 * 1024);
if (requestedUploadMb * 1024 * 1024 > HARD_MAX_UPLOAD_BYTES) {
  rejected.push(
    `MAX_UPLOAD_MB=${requestedUploadMb} (above the supported 50 MB) - using 50 MB`,
  );
}
const uploadCapacity = resolveUploadCapacity({
  configuredBytes: configuredMaxUploadBytes,
  memoryLimitBytes: containerMemoryLimitBytes(),
});

/**
 * The storage bucket's own per-object limit, when it is lower than the app's.
 *
 * Supabase Storage refuses an object above the bucket's `file_size_limit` with
 * a 413. Advertising the app's 50 MB there would promise a size that can never
 * be stored, so the startup probe records the bucket figure and the served
 * limit becomes the smaller of the two. Null means "not known", never "no
 * limit" - an unknown bucket limit is handled when the upload itself fails.
 */
let storageLimitBytes = null;

export function noteStorageLimit(bytes) {
  const value = Number(bytes);
  storageLimitBytes = Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
  return storageLimitBytes;
}

export function storageLimit() {
  return storageLimitBytes;
}

export const config = Object.freeze({
  version: '0.1.0',
  env: envName,
  trustProxy,
  port: num('PORT', 8787, { min: 1, max: 65535 }),
  corsAllowedOrigins: str('CORS_ALLOWED_ORIGINS')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  projectRoot: PROJECT_ROOT,
  dataDir: str('LEARNSPHERE_DATA_DIR') || path.join(SERVER_ROOT, 'data'),

  upload: {
    // The served cap is the smaller of MAX_UPLOAD_MB (itself clamped to the
    // 50 MB product ceiling) and a share of the memory this process is allowed
    // to use. The upload is held in memory and pdfjs needs more while it
    // parses. See uploadCapacity.js for the rule.
    hardMaxBytes: HARD_MAX_UPLOAD_BYTES,
    // A getter, so a bucket limit learned at startup is reflected everywhere
    // the limit is read: multer, validation, /api/config and the UI.
    get maxBytes() {
      return storageLimitBytes ? Math.min(uploadCapacity.maxBytes, storageLimitBytes) : uploadCapacity.maxBytes;
    },
    get storageLimited() {
      return Boolean(storageLimitBytes) && storageLimitBytes < uploadCapacity.maxBytes;
    },
    configuredMaxBytes: uploadCapacity.configuredBytes,
    memoryLimited: uploadCapacity.memoryLimited,
    memoryLimitBytes: uploadCapacity.memoryLimitBytes,
    maxDocuments: num('MAX_DOCUMENTS', 50, { min: 1, max: 1000 }),
    maxFilesPerRequest: num('MAX_FILES_PER_UPLOAD', 10, { min: 1, max: 50 }),
    // How long one file may spend being read and indexed before the upload is
    // stopped with a real message. It must stay below the server's 15-minute
    // request timeout, so the student always receives an answer.
    processingTimeoutMs: num('PROCESSING_TIMEOUT_MS', 10 * 60 * 1000, { min: 30_000, max: 14 * 60 * 1000 }),
    // Every extension here has a reader in documents/extract.js. The list is
    // exported through publicConfig() so the upload control can advertise
    // exactly what the server will accept instead of a hard-coded guess.
    allowedExtensions: [
      '.pdf',
      '.txt',
      '.md',
      '.markdown',
      '.docx',
      '.doc',
      '.docm',
      '.rtf',
      '.odt',
      '.png',
      '.jpg',
      '.jpeg',
    ],
    allowedMimeTypes: [
      'application/pdf',
      'text/plain',
      'text/markdown',
      'text/rtf',
      'application/rtf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-word.document.macroEnabled.12',
      'application/vnd.oasis.opendocument.text',
      'image/png',
      'image/jpeg',
      'application/octet-stream', // browsers are inconsistent for .md, .odt, .doc and images
    ],
  },

  retrieval: {
    topK: num('RETRIEVAL_TOP_K', 4, { min: 1, max: 12 }),
    // Minimum IDF-weighted query-term coverage for a passage to count as
    // "supported by your material". Below this we say so honestly.
    minScore: Number.parseFloat(str('RETRIEVAL_MIN_SCORE', '0.35')) || 0.35,
    contextChars: num('RETRIEVAL_CONTEXT_CHARS', 6000, { min: 1000, max: 40000 }),
    // A summary has to cover a whole document, so it is allowed a wider budget
    // than a question answer. Passages are sampled evenly across the document
    // up to this size rather than ranked by relevance.
    summaryChars: num('SUMMARY_CONTEXT_CHARS', 9000, { min: 2000, max: 40000 }),
  },

  //
  // Live web context. Answers about current affairs used to be a caveat and
  // nothing else; this lets the teacher read a few live headlines instead of
  // reciting a training snapshot. Both sources are keyless, so this works on a
  // deployment with no extra account. LIVE_WEB=off disables every outbound
  // lookup, which is what the test suite uses.
  live: {
    enabled: (str('LIVE_WEB') || 'on').toLowerCase() !== 'off',
    // Office lookups fetch a search page and an infobox sequentially; 5 s was
    // close to the real round-trip time on a normal connection, so a slightly
    // slow lookup returned no result and the answer said "cannot verify".
    timeoutMs: num('LIVE_WEB_TIMEOUT_MS', 9000, { min: 1000, max: 20000 }),
    maxResults: num('LIVE_WEB_MAX_RESULTS', 4, { min: 1, max: 8 }),
  },

  /**
   * Pictures that explain an answer. The search source (Wikimedia Commons) is
   * keyless; the generator is a keyless public endpoint. ILLUSTRATIONS=off
   * turns the feature off without touching the answer flow.
   */
  illustrations: {
    enabled: (str('ILLUSTRATIONS') || 'on').toLowerCase() !== 'off',
    searchTimeoutMs: num('ILLUSTRATION_SEARCH_TIMEOUT_MS', 7000, { min: 1000, max: 30000 }),
  },

  /**
   * Figure extraction. Stage 0 of Phase 6: figures are cut out, bounded and
   * stored with their page number. No model is called, and `vision` below is
   * always off in this stage.
   */
  figures: {
    enabled: (str('FIGURES') || 'on').toLowerCase() !== 'off',
    maxFigures: num('FIGURES_MAX_PER_DOC', 20, { min: 1, max: 100 }),
    maxPages: num('FIGURES_MAX_PAGES', 60, { min: 1, max: 600 }),
    minDrawnWidth: num('FIGURES_MIN_WIDTH', 120, { min: 8, max: 2000 }),
    minDrawnHeight: num('FIGURES_MIN_HEIGHT', 90, { min: 8, max: 2000 }),
    maxSide: num('FIGURES_MAX_SIDE', 1024, { min: 256, max: 2048 }),
    maxBytes: num('FIGURES_MAX_BYTES', 900_000, { min: 50_000, max: 5_000_000 }),
    padPoints: 6,
    renderScale: 2,
    vectorFallback: (str('FIGURES_VECTOR_FALLBACK') || 'on').toLowerCase() !== 'off',
    minPathOps: 5,
    maxTextCharsForVector: 120,
    // 'object' | 'disk' | 'none'. See figureStorageMode above.
    storageMode: figureStorageMode,
  },

  /**
   * Vision descriptions are Stage 2: a stored figure crop is sent to the
   * configured Gemini model and the structured description is stored with its
   * page, indexed for retrieval and shown beside the original image.
   */
  vision,
  voice,

  /**
   * OCR and table/image extraction. OCR is optional on purpose: it costs CPU and
   * memory, so a deployment can turn it off. When it is off, a scanned PDF is
   * still stored and reported honestly as having no searchable text.
   */
  ocr: {
    enabled: (str('OCR') || 'on').toLowerCase() !== 'off',
    // Only languages with a bundled Tesseract model and an actual need here.
    languages: (str('OCR_LANGUAGES') || 'eng+ben')
      .split('+')
      .map((code) => code.trim().toLowerCase())
      .filter((code) => ['eng', 'ben'].includes(code))
      .filter((code, index, list) => list.indexOf(code) === index)
      .join('+') || 'eng',
    // Rendering and recognising more than this many scanned pages in one
    // request is slow; the rest are reported, not silently skipped. 20 covers
    // a typical scanned chapter and all 13 legacy-mapped pages of the supplied
    // Bengali Biology PDF, so pages are not left unread by default.
    maxPages: num('OCR_MAX_PAGES', 20, { min: 1, max: 100 }),
    timeoutMs: num('OCR_PAGE_TIMEOUT_MS', 60000, { min: 5000, max: 180000 }),
    // 2x is enough for 11pt text and keeps each page image small.
    scale: num('OCR_PAGE_SCALE', 2, { min: 1, max: 4 }),
    // A page below this mean confidence is listed for review. The text is still
    // stored, but the student is told which pages need checking.
    minConfidence: num('OCR_MIN_CONFIDENCE', 60, { min: 0, max: 100 }),
    // Where tesseract.js keeps the downloaded language model. The OS temp
    // directory is writable on Render and never inside the repository.
    cacheDir: str('OCR_CACHE_DIR'),
    // A local tessdata directory, for an offline deployment that ships the
    // models itself. Empty means tesseract.js downloads them on first use.
    langPath: str('OCR_LANG_PATH'),
  },

  limits: {
    rateLimitPerMinute: num('RATE_LIMIT_PER_MINUTE', 120, { min: 10, max: 10000 }),
    jsonBodyLimit: '256kb',
    chatQuestionMaxChars: num('CHAT_QUESTION_MAX_CHARS', 2000, { min: 1, max: 20000 }),
    maxQuizQuestions: num('MAX_QUIZ_QUESTIONS', 20, { min: 1, max: 50 }),
    maxFlashcards: num('MAX_FLASHCARDS', 20, { min: 1, max: 50 }),
    maxChatMessagesPerSession: num('MAX_CHAT_MESSAGES', 200, { min: 1, max: 5000 }),
  },

  /**
   * Subscription entitlements. Billing is not implemented; plans exist so
   * server-side limits are explicit and an administrator can assign a pilot
   * plan by environment variable without a code change.
   */
  entitlements: {
    defaultPlan: (str('LEARNSPHERE_DEFAULT_PLAN') || 'free').toLowerCase(),
    assignments: str('LEARNSPHERE_PLAN_ASSIGNMENTS'),
    freeMonthlyQuestions: num('FREE_MONTHLY_AI_QUESTIONS', 500, { min: 1, max: 100000 }),
    plusMonthlyQuestions: num('PLUS_MONTHLY_AI_QUESTIONS', 3000, { min: 1, max: 500000 }),
    institutionMonthlyQuestions: num('INSTITUTION_MONTHLY_AI_QUESTIONS', 20000, { min: 1, max: 1000000 }),
    // 0 keeps the existing MAX_DOCUMENTS limit for the Free plan.
    freeMaxDocuments: num('FREE_MAX_DOCUMENTS', 0, { min: 0, max: 10000 }),
    plusMaxDocuments: num('PLUS_MAX_DOCUMENTS', 200, { min: 1, max: 10000 }),
    institutionMaxDocuments: num('INSTITUTION_MAX_DOCUMENTS', 1000, { min: 1, max: 10000 }),
  },

  auth: {
    mode: authMode,
    /**
     * 'open' (default) lets any visitor create an account. 'closed' stops new
     * sign-ups while leaving existing accounts working, and the UI states that
     * registration is closed instead of offering a form that cannot succeed.
     */
    registrationPolicy: (str('AUTH_REGISTRATION_POLICY') || 'open').toLowerCase() === 'closed' ? 'closed' : 'open',
    sessionTtlDays: num('SESSION_TTL_DAYS', 14, { min: 1, max: 90 }),
    cookieName: 'ls_session',
    resetTokenTtlMinutes: num('AUTH_RESET_TTL_MINUTES', 30, { min: 5, max: 120 }),
    // No email provider is bundled. On non-production deployments the reset
    // token is returned to the page so the flow can actually be completed;
    // production returns the same generic answer and logs nothing sensitive.
    // Set AUTH_DEV_RESET=0 to hide even the development token.
    devReset: str('AUTH_DEV_RESET') === '0' ? false : envName !== 'production',
    resetEmailConfigured: Boolean(str('AUTH_RESET_EMAIL')),
  },

  ai,
  embeddings,
  firebase,
  supabase,

  /** Environment variables that were set but rejected, with the value used instead. */
  warnings: rejected,

  /** Whitelisted, safe-to-expose configuration for the frontend. */
  publicConfig() {
    return {
      appVersion: this.version,
      ai: {
        providerId: this.ai.providerId,
        label: this.ai.label,
        model: this.ai.model,
        configured: this.ai.configured,
        // 'live' == real model answers. 'demo' == deterministic local answers.
        mode: this.ai.configured ? 'live' : 'demo',
        privacy: this.ai.privacy,
        providerTrainsOnData: this.ai.providerTrainsOnData,
        missingEnvVars: this.ai.missing,
        // Which providers can answer, primary first. Ids, labels and models
        // only - keys never leave the server.
        providers: [
          {
            id: this.ai.providerId,
            label: this.ai.label,
            model: this.ai.model,
            role: 'primary',
            configured: this.ai.configured,
          },
          ...this.ai.fallbacks.map((fallback) => ({
            id: fallback.providerId,
            label: fallback.label,
            model: fallback.model,
            role: 'fallback',
            configured: true,
          })),
        ],
      },
      retrieval: {
        topK: this.retrieval.topK,
        minScore: this.retrieval.minScore,
        // Whether a vector signal is added to BM25. When false, retrieval is
        // keyword-only, which is a working mode, not an error.
        semantic: this.embeddings.enabled,
        embeddingModel: this.embeddings.enabled ? this.embeddings.model : null,
      },
      auth: {
        mode: this.auth.mode,
        passwordReset: {
          emailConfigured: this.auth.resetEmailConfigured,
          // True only where the server deliberately shows the one-time token.
          devToken: this.auth.devReset,
        },
        // True only when the server verifies identity. The UI uses this to
        // decide between "sign in" and the profile switcher, and must never
        // present a profile id as an account.
        accounts: this.auth.mode !== 'local',
        // Which provider signs people in: Firebase when the server can verify
        // its tokens, otherwise the built-in password accounts (local demo and
        // any account not yet migrated).
        provider: this.firebase.configured ? 'firebase' : 'password',
        firebaseConfigured: this.firebase.configured,
        // Where application data lives. The UI only uses this for diagnostics.
        store: this.supabase.configured ? 'supabase' : 'json',
        // Whether a visitor may create an account at all, so the form can say
        // so before a request is made.
        registrationPolicy: this.auth.registrationPolicy,
        invitationOnly: this.auth.registrationPolicy === 'closed',
        sessionTtlDays: this.auth.sessionTtlDays,
      },
      ocr: {
        enabled: this.ocr.enabled,
        languages: this.ocr.languages,
        maxPages: this.ocr.maxPages,
      },
      figures: {
        enabled: this.figures.enabled,
        maxFigures: this.figures.maxFigures,
        maxPages: this.figures.maxPages,
        // 'object' (durable), 'disk' (development only) or 'none'.
        storage: this.figures.storageMode,
      },
      vision: {
        enabled: this.vision.enabled,
        stage: this.vision.stage,
        provider: this.vision.provider,
        model: this.vision.enabled ? this.vision.model : null,
        maxFigures: this.vision.maxFigures,
      },
      limits: {
        maxUploadBytes: this.upload.maxBytes,
        hardMaxUploadBytes: this.upload.hardMaxBytes,
        configuredMaxUploadBytes: this.upload.configuredMaxBytes,
        uploadLimitedByMemory: this.upload.memoryLimited,
        // True when the storage bucket's own limit is lower than the memory cap.
        uploadLimitedByStorage: this.upload.storageLimited,
        // The bucket's own per-object limit in bytes, or null when it was not
        // read. Exposed so the UI can explain which rule set the number it
        // shows, instead of a generic "the limit is lower than configured".
        storageMaxUploadBytes: storageLimitBytes,
        maxDocuments: this.upload.maxDocuments,
        maxFilesPerUpload: this.upload.maxFilesPerRequest,
        allowedExtensions: this.upload.allowedExtensions,
        maxQuizQuestions: this.limits.maxQuizQuestions,
        maxFlashcards: this.limits.maxFlashcards,
        chatQuestionMaxChars: this.limits.chatQuestionMaxChars,
      },
    };
  },
});

export default config;
