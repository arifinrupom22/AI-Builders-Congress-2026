/**
 * LearnSphere AI — API client.
 *
 * One thin wrapper around fetch so every request:
 *   - is prefixed with /api (the Vite dev server proxies it to Express),
 *   - carries the study-profile header the server uses to scope data,
 *   - turns an error response into a typed ApiError instead of a raw Response.
 *
 * The server never trusts the client, so nothing here is a security boundary:
 * it exists to keep the UI code free of fetch/bookkeeping noise.
 */

import { firebaseIdToken } from './firebase.js';

const LEARNER_STORAGE_KEY = 'learnsphere.learnerId';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
export const DEFAULT_LEARNER_ID = 'local';
const LEARNER_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The CSRF token is issued by the server as a readable cookie and echoed back
 * in a header. The HttpOnly session cookie is what actually authenticates; the
 * header proves the request came from this origin's own JavaScript.
 */
function csrfToken() {
  try {
    const match = document.cookie.match(/(?:^|;\s*)ls_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

/** A failed API call, with the server's machine-readable code attached. */
export class ApiError extends Error {
  constructor(message, { status = 0, code = 'network_error', details = null, requestId = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** Field-level validation messages, when the server rejected the input. */
  get fields() {
    return Array.isArray(this.details?.fields) ? this.details.fields : [];
  }

  get isOffline() {
    return this.status === 0;
  }

  get isRateLimited() {
    return this.status === 429;
  }
}

export function normaliseLearnerId(raw) {
  const trimmed = String(raw ?? '').trim();
  return LEARNER_RE.test(trimmed) ? trimmed : DEFAULT_LEARNER_ID;
}

/** The active study profile. Stored locally; not an authentication mechanism. */
export function getLearnerId() {
  try {
    const stored = normaliseLearnerId(window.localStorage.getItem(LEARNER_STORAGE_KEY));
    return stored;
  } catch {
    return DEFAULT_LEARNER_ID;
  }
}

export function setLearnerId(raw) {
  const id = normaliseLearnerId(raw);
  try {
    window.localStorage.setItem(LEARNER_STORAGE_KEY, id);
  } catch {
    /* private browsing — the profile simply will not persist */
  }
  return id;
}

function buildQuery(params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    query.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

/** Identity and CSRF headers, shared by JSON and stream requests. */
async function baseHeaders(method, accept = 'application/json') {
  const headers = { 'X-Learner-Id': getLearnerId(), Accept: accept };
  // With Firebase configured the ID token is the credential. The server
  // verifies its signature and derives the account id from it; the header
  // below is only a data-scoping hint for local mode.
  const idToken = await firebaseIdToken().catch(() => null);
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  if (!SAFE_METHODS.has(method)) {
    const token = csrfToken();
    if (token) headers['X-CSRF-Token'] = token;
  }
  return headers;
}

/**
 * Read one Server-Sent Events answer.
 *
 * `status` events name a real stage of the server's work, `delta` events carry
 * the answer as it is written, and `done` carries the verified answer that is
 * stored in the session. A stream that stops before `done` is an error, not a
 * short answer.
 */
async function streamRequest(path, { body, signal, onStatus, onDelta } = {}) {
  const headers = await baseHeaders('POST', 'text/event-stream');
  headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
      signal,
      credentials: 'include',
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(
      'Cannot reach the LearnSphere AI server. Start it with "npm run dev" and try again.',
      { code: 'network_error' },
    );
  }

  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => '');
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    const error = data?.error ?? {};
    throw new ApiError(error.message || `Request failed with status ${response.status}.`, {
      status: response.status,
      code: error.code ?? 'http_error',
      details: error.details ?? null,
      requestId: error.requestId ?? null,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let answer = null;
  let failure = null;

  const handleBlock = (block) => {
    let event = 'message';
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) return; // a keep-alive comment
    let payload = null;
    try {
      payload = JSON.parse(dataLines.join('\n'));
    } catch {
      return;
    }
    if (event === 'status') onStatus?.(payload);
    else if (event === 'delta') onDelta?.(String(payload.text ?? ''));
    else if (event === 'done') answer = payload;
    else if (event === 'error') failure = payload;
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? '';
    for (const block of blocks) handleBlock(block);
  }
  if (buffer.trim()) handleBlock(buffer);

  if (failure) {
    throw new ApiError(failure.message || 'The AI Teacher could not answer that question.', {
      code: failure.code ?? 'http_error',
      status: 500,
    });
  }
  if (!answer) {
    throw new ApiError('The answer stream ended before the answer arrived. Try again.', {
      code: 'stream_incomplete',
      status: 0,
    });
  }
  return answer;
}

/**
 * @param {string} path path after /api, e.g. "/materials"
 * @param {{method?:string, body?:unknown, signal?:AbortSignal, acceptStatuses?:number[]}} options
 */
async function request(path, { method = 'GET', body, signal, acceptStatuses = [] } = {}) {
  const headers = await baseHeaders(method);
  let payload;
  if (body instanceof FormData) {
    payload = body; // let the browser set the multipart boundary
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let response;
  try {
    // Cookies are how a signed-in account's session travels; in local mode
    // there is simply no session cookie to send.
    response = await fetch(`${API_BASE_URL}/api${path}`, {
      method,
      headers,
      body: payload,
      signal,
      credentials: 'include',
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(
      'Cannot reach the LearnSphere AI server. Start it with "npm run dev" and try again.',
      { code: 'network_error' },
    );
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok && !acceptStatuses.includes(response.status)) {
    const error = data?.error ?? {};
    throw new ApiError(error.message || `Request failed with status ${response.status}.`, {
      status: response.status,
      code: error.code ?? 'http_error',
      details: error.details ?? null,
      requestId: error.requestId ?? null,
    });
  }

  if (!response.ok) {
    // An accepted non-2xx (e.g. 422 on upload) still carries a useful body.
    return { ...data, __status: response.status };
  }

  if (data === null) {
    throw new ApiError('The server returned a response the app could not read.', {
      status: response.status,
      code: 'malformed_response',
    });
  }
  return data;
}

/**
 * Load a protected illustration as an object URL.
 *
 * An `<img src>` cannot send an Authorization header, so under Firebase auth the
 * picture request would be answered with 401 and the figure would simply be
 * broken. The image is fetched with the same headers as every other API call and
 * handed to the page as a blob URL, which the browser can show.
 *
 * @param {string} imageUrl the `/api/illustrations/<file>` path the server returned
 * @param {{signal?:AbortSignal}} [options]
 * @returns {Promise<string>} an object URL; the caller must revoke it
 */
async function fetchImageObjectUrl(imageUrl, { signal } = {}) {
  const path = String(imageUrl ?? '');
  const url = path.startsWith('/api') ? `${API_BASE_URL}${path}` : `${API_BASE_URL}/api${path}`;
  const headers = await baseHeaders('GET', 'image/*,image/svg+xml');
  let response;
  try {
    response = await fetch(url, { headers, signal, credentials: 'include' });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('The picture could not be loaded.', { code: 'network_error' });
  }
  if (!response.ok) {
    throw new ApiError('The picture could not be loaded.', {
      status: response.status,
      code: 'image_unavailable',
    });
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

/**
 * The stored original as a Blob, fetched with this session's headers.
 *
 * An `<iframe src>` or a new tab cannot send an Authorization header under
 * Firebase auth, so the document is fetched like every other API call and put
 * in an object URL. The caller must revoke the URL when it closes.
 *
 * @param {string} materialId
 * @param {{signal?:AbortSignal}} [options]
 * @returns {Promise<Blob>}
 */
async function fetchMaterialFileBlob(materialId, { signal } = {}) {
  const url = `${API_BASE_URL}/api/materials/${encodeURIComponent(materialId)}/file`;
  const headers = await baseHeaders('GET', 'application/pdf,application/octet-stream');
  let response;
  try {
    response = await fetch(url, { headers, signal, credentials: 'include' });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('The original document could not be loaded.', { code: 'network_error' });
  }
  if (!response.ok) {
    throw new ApiError('The original document is not available for this source.', {
      status: response.status,
      code: 'file_unavailable',
    });
  }
  return response.blob();
}

/**
 * A figure crop as an object URL.
 *
 * Same reason as the other protected images: an `<img src>` cannot send the
 * session header, so the crop is fetched like every other API call and shown
 * from a blob URL. The caller must revoke it.
 */
async function fetchFigureObjectUrl(materialId, figureId, { signal } = {}) {
  const url = `${API_BASE_URL}/api/materials/${encodeURIComponent(materialId)}/figures/${encodeURIComponent(figureId)}/image`;
  const headers = await baseHeaders('GET', 'image/png,image/jpeg');
  let response;
  try {
    response = await fetch(url, { headers, signal, credentials: 'include' });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('The figure image could not be loaded.', { code: 'network_error' });
  }
  if (!response.ok) {
    throw new ApiError('The figure image is not available on this server.', {
      status: response.status,
      code: 'figure_image_unavailable',
    });
  }
  return URL.createObjectURL(await response.blob());
}

export const api = {
  // --- illustrations ----------------------------------------------------------
  /** A protected picture as an object URL, fetched with this session's headers. */
  illustrationImage: (imageUrl, options) => fetchImageObjectUrl(imageUrl, options),

  // --- accounts -------------------------------------------------------------
  /** Always 200; `user` is null when signed out. */
  session: () => request('/auth/session'),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload }),
  register: (payload) => request('/auth/register', { method: 'POST', body: payload }),
  logout: () => request('/auth/logout', { method: 'POST', body: {} }),
  requestPasswordReset: (email) =>
    request('/auth/password-reset/request', { method: 'POST', body: { email } }),
  confirmPasswordReset: (payload) =>
    request('/auth/password-reset/confirm', { method: 'POST', body: payload }),

  // --- account ---------------------------------------------------------------
  account: () => request('/account'),
  updateProfile: (patch) => request('/account/profile', { method: 'PATCH', body: patch }),
  /** Requires the current password; the server revokes every other session. */
  changePassword: (payload) => request('/account/password', { method: 'POST', body: payload }),
  exportAccount: () => request('/account/export'),
  deleteAccount: (payload = {}) => request('/account', { method: 'DELETE', body: payload }),

  // --- system ---------------------------------------------------------------
  config: () => request('/config'),
  health: () => request('/health'),
  /** Plan, feature entitlements and this month's server-counted usage. */
  entitlements: () => request('/entitlements'),
  /** One structured user feedback response; stored against the caller's profile. */
  submitFeedback: (payload) => request('/feedback', { method: 'POST', body: payload }),
  metaOptions: () => request('/materials/meta/options'),

  // --- materials ------------------------------------------------------------
  listMaterials: () => request('/materials'),
  getMaterial: (id) => request(`/materials/${encodeURIComponent(id)}`),
  /** The stored original, for the citation viewer. Returns a Blob. */
  materialFile: (id, options) => fetchMaterialFileBlob(id, options),
  /** Extracted figures of one document: page numbers and status, no bytes. */
  getFigures: (id) => request(`/materials/${encodeURIComponent(id)}/figures`),
  /** One figure crop as an object URL. The caller must revoke it. */
  figureImage: (id, figureId, options) => fetchFigureObjectUrl(id, figureId, options),
  getPassages: (id, { page = 1, limit = 5 } = {}) =>
    request(`/materials/${encodeURIComponent(id)}/passages${buildQuery({ page, limit })}`),
  /** Extracted text grouped by page, with OCR confidence for the review panel. */
  getMaterialPages: (id) => request(`/materials/${encodeURIComponent(id)}/pages`),
  /** Re-read a stored original using the current extraction and OCR settings. */
  reprocessMaterial: (id) =>
    request(`/materials/${encodeURIComponent(id)}/reprocess`, { method: 'POST', body: {} }),
  /** Replace one page's extracted text and re-index that page. */
  savePageText: (id, pageNumber, text) =>
    request(`/materials/${encodeURIComponent(id)}/pages/${encodeURIComponent(pageNumber)}/text`, {
      method: 'PUT',
      body: { text },
    }),
  searchMaterials: ({ q, limit = 8, materialIds } = {}) =>
    request(`/materials/search${buildQuery({ q, limit, materialIds })}`),
  /**
   * Upload one file with real byte progress.
   *
   * fetch() cannot report upload progress, so this one call uses XHR. The
   * phases matter: `uploading` is the bytes leaving the browser, `processing`
   * is the server extracting and indexing the document, which can take much
   * longer for a scanned PDF than the transfer itself.
   *
   * @param {File} file
   * @param {{signal?:AbortSignal, onProgress?:(info:{phase:'uploading'|'processing', loaded:number, total:number, percent:number})=>void}} [options]
   */
  uploadMaterial: (file, { signal, onProgress } = {}) => {
    const form = new FormData();
    form.append('file', file);
    // 422 means "stored, but the text could not be extracted" — a real answer,
    // not a transport failure, so the UI decides what to say about it.
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener?.('abort', onAbort);
        fn(value);
      };

      baseHeaders('POST')
        .then((headers) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', `${API_BASE_URL}/api/materials`);
          xhr.withCredentials = true;
          xhr.setRequestHeader('Accept', 'application/json');
          xhr.setRequestHeader('X-Learner-Id', headers['X-Learner-Id']);
          if (headers.Authorization) xhr.setRequestHeader('Authorization', headers.Authorization);
          if (headers['X-CSRF-Token']) xhr.setRequestHeader('X-CSRF-Token', headers['X-CSRF-Token']);

          xhr.upload.onprogress = (event) => {
            if (!event.lengthComputable) return;
            onProgress?.({
              phase: 'uploading',
              loaded: event.loaded,
              total: event.total,
              percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
            });
          };
          xhr.upload.onload = () => {
            const total = file?.size ?? 0;
            onProgress?.({ phase: 'processing', loaded: total, total, percent: 100 });
          };
          // A safety net above the server's own 15-minute request limit. The
          // server answers first in practice, but a proxy that drops a long
          // request would otherwise leave the browser waiting for ever.
          xhr.timeout = 16 * 60 * 1000;
          xhr.ontimeout = () =>
            finish(
              reject,
              new ApiError(
                'The server did not answer within the upload time limit. Open My Materials to check whether the file was indexed, then try again.',
                { code: 'upload_timeout' },
              ),
            );
          xhr.onerror = () =>
            finish(
              reject,
              new ApiError(
                'Cannot reach the LearnSphere AI server. Start it with "npm run dev" and try again.',
                { code: 'network_error' },
              ),
            );
          xhr.onabort = () => {
            const error = new Error('The upload was cancelled.');
            error.name = 'AbortError';
            finish(reject, error);
          };
          xhr.onload = () => {
            let data = null;
            try {
              data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
            } catch {
              data = null;
            }
            if (xhr.status >= 200 && xhr.status < 300) {
              if (!data) {
                finish(
                  reject,
                  new ApiError('The server returned a response the app could not read.', {
                    status: xhr.status,
                    code: 'malformed_response',
                  }),
                );
                return;
              }
              finish(resolve, data);
              return;
            }
            if (xhr.status === 422 && data) {
              finish(resolve, { ...data, __status: 422 });
              return;
            }
            const error = data?.error ?? {};
            finish(
              reject,
              new ApiError(error.message || `Request failed with status ${xhr.status}.`, {
                status: xhr.status,
                code: error.code ?? 'http_error',
                details: error.details ?? null,
                requestId: error.requestId ?? null,
              }),
            );
          };

          const onAbort = () => xhr.abort();
          if (signal) {
            if (signal.aborted) {
              onAbort();
              return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
          }
          xhr.send(form);
        })
        .catch((err) => finish(reject, err));
    });
  },
  deleteMaterial: (id) => request(`/materials/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Learner-set organisation: subject, tags, pinned. Content is untouched. */
  organiseMaterial: (id, patch) =>
    request(`/materials/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),

  // --- AI teacher -----------------------------------------------------------
  ask: (payload) => request('/chat', { method: 'POST', body: payload }),
  /** The same answer, streamed: `onDelta` gets the text as it is written. */
  askStream: (payload, handlers = {}) => streamRequest('/chat/stream', { body: payload, ...handlers }),
  /** One explanatory picture for a finished answer; null when none is found. */
  illustrate: ({ question, answer, signal }) =>
    request('/illustrations', { method: 'POST', body: { question, answer }, signal }),
  listSessions: () => request('/chat/sessions'),
  getSession: (id) => request(`/chat/sessions/${encodeURIComponent(id)}`),
  renameSession: (id, title) =>
    request(`/chat/sessions/${encodeURIComponent(id)}`, { method: 'PATCH', body: { title } }),
  deleteSession: (id) => request(`/chat/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  /** Server speech-to-text fallback: one recorded clip in, transcript text out. */
  transcribeVoice: (audio, language = 'auto', signal) => {
    const form = new FormData();
    form.append('audio', audio, audio?.name || 'question.webm');
    form.append('language', language || 'auto');
    return request('/voice/transcribe', { method: 'POST', body: form, signal });
  },

  // --- practice quizzes -----------------------------------------------------
  generateQuiz: (payload) => request('/quiz/generate', { method: 'POST', body: payload }),
  listQuizzes: () => request('/quiz'),
  getQuiz: (id) => request(`/quiz/${encodeURIComponent(id)}`),
  /** Concept-level feedback for one wrong answer; confidence is context only. */
  diagnoseGap: (id, { questionId, confidence = null }) =>
    request(`/quiz/${encodeURIComponent(id)}/gap`, {
      method: 'POST',
      body: { questionId, confidence },
    }),
  /** `elapsedSeconds` is context for the optional study timer, never a score input. */
  submitQuiz: (id, answers, elapsedSeconds = null) =>
    request(`/quiz/${encodeURIComponent(id)}/submit`, {
      method: 'POST',
      body: { answers, ...(elapsedSeconds != null ? { elapsedSeconds } : {}) },
    }),

  // --- flashcards ----------------------------------------------------------
  generateFlashcards: (payload) => request('/flashcards/generate', { method: 'POST', body: payload }),
  listFlashcardDecks: () => request('/flashcards'),
  getFlashcardDeck: (id) => request(`/flashcards/${encodeURIComponent(id)}`),
  reviewFlashcards: (id, results) =>
    request(`/flashcards/${encodeURIComponent(id)}/review`, { method: 'POST', body: { results } }),
  deleteFlashcardDeck: (id) => request(`/flashcards/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** The "Due for review" queue. `summary` asks for counts only (entry points). */
  dueFlashcards: ({ limit, summary } = {}) =>
    request(`/flashcards/due${buildQuery({ limit, summary: summary ? '1' : undefined })}`),
  /** Push one card's due date later. Records no rating. */
  snoozeFlashcard: (id, cardId, minutes) =>
    request(`/flashcards/${encodeURIComponent(id)}/snooze`, {
      method: 'POST',
      body: { cardId, ...(minutes ? { minutes } : {}) },
    }),

  // --- study summaries ------------------------------------------------------
  summarise: (payload) => request('/summary', { method: 'POST', body: payload }),
  summaryOptions: () => request('/summary/meta/options'),
  /** One saved summary per material, newest first. */
  savedSummaries: () => request('/summary/saved'),
  savedSummary: (id) => request(`/summary/saved/${encodeURIComponent(id)}`),
  deleteSavedSummary: (id) => request(`/summary/saved/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // --- Visual Study Studio --------------------------------------------------
  /** Builds one source-grounded visual; 422 explains what the material lacks. */
  generateVisual: (payload) => request('/visuals/generate', { method: 'POST', body: payload }),
  visualOptions: () => request('/visuals/meta/options'),
  listVisuals: () => request('/visuals'),
  getVisual: (id) => request(`/visuals/${encodeURIComponent(id)}`),
  deleteVisual: (id) => request(`/visuals/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // --- guided learning path -------------------------------------------------
  /** Builds a grounded path; 422 explains what the material does not cover. */
  generatePath: (payload) => request('/learning-path/generate', { method: 'POST', body: payload }),
  listPaths: () => request('/learning-path'),
  getPath: (id) => request(`/learning-path/${encodeURIComponent(id)}`),
  deletePath: (id) => request(`/learning-path/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Marks one step done or not done — the learner's own record, never scored. */
  setStepCompleted: (id, stepId, completed) =>
    request(`/learning-path/${encodeURIComponent(id)}/progress`, {
      method: 'PATCH',
      body: { stepId, completed },
    }),
  /** Builds a step's studio visual once; the result is stored on the path. */
  generateStepVisual: (id, stepId) =>
    request(`/learning-path/${encodeURIComponent(id)}/steps/${encodeURIComponent(stepId)}/visual`, {
      method: 'POST',
      body: {},
    }),

  // --- personalised learning ------------------------------------------------
  /** Class, subject and syllabus names the profile form offers. */
  curriculum: () => request('/curriculum'),
  learningProfile: () => request('/learning/profile'),
  saveLearningProfile: (payload) => request('/learning/profile', { method: 'PUT', body: payload }),
  learningRevision: () => request('/learning/revision'),
  markRevisionTopic: (topic, action) =>
    request('/learning/revision/focus', { method: 'POST', body: { topic, action } }),
  learningAnalytics: () => request('/learning/analytics'),

  // --- progress -------------------------------------------------------------
  progress: () => request('/progress'),
  revision: () => request('/progress/revision'),

  // --- learning DNA ---------------------------------------------------------
  /** Read-only evidence profile derived from this profile's attempts and ratings. */
  learningDna: () => request('/dna'),

  // --- adaptive exam coach --------------------------------------------------
  /** The next recommended quiz and the plan behind it; read-only. */
  coachPlan: () => request('/coach/plan'),

  // --- teach-back ------------------------------------------------------------
  /** Word-level, source-grounded feedback; read-only and never graded. */
  teachBack: (payload) => request('/teachback', { method: 'POST', body: payload }),

  // --- study plan -----------------------------------------------------------
  listPlans: () => request('/plan'),
  planToday: () => request('/plan/today'),
  getPlan: (id) => request(`/plan/${encodeURIComponent(id)}`),
  createPlan: (payload) => request('/plan', { method: 'POST', body: payload }),
  updatePlan: (id, patch) => request(`/plan/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  setPlanTask: (id, taskId, status) =>
    request(`/plan/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: { status },
    }),
  reschedulePlanTask: (id, taskId, date) =>
    request(`/plan/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: { date },
    }),
  refreshPlan: (id) => request(`/plan/${encodeURIComponent(id)}/refresh`, { method: 'POST', body: {} }),
  deletePlan: (id) => request(`/plan/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export default api;
