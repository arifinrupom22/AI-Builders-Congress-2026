/**
 * Gemini text embeddings (optional).
 *
 * BM25 stays the always-on retrieval engine: it needs no key, no network and no
 * storage beyond the passages themselves. This module adds a second, optional
 * signal for the case BM25 handles worst - a question that uses different words
 * from the notes (a paraphrase, or a Bangla question against English notes).
 *
 * Rules:
 *  - No key means no embeddings. `enabled` is false and retrieval stays BM25.
 *  - An embedding failure never fails an upload or a search. The passage keeps
 *    its text (BM25 still finds it) and the search falls back to BM25.
 *  - Only passage text and the question are sent. No file, no learner id, no
 *    conversation history.
 *  - Vectors are stored next to the passage they describe, so a rebuild does
 *    not pay for the same text twice.
 *
 * Endpoint: Gemini `batchEmbedContents` / `embedContent`. Task types are set so
 * the document and query spaces are the pair Google trained for retrieval.
 */

const DEFAULTS = {
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  model: 'gemini-embedding-001',
  dimensions: 768,
  batchSize: 50,
  maxInputChars: 2000,
};

/** Cosine similarity for two same-length vectors. Returns 0 for bad input. */
export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function clip(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > DEFAULTS.maxInputChars ? value.slice(0, DEFAULTS.maxInputChars) : value;
}

export function createEmbedder({ config, logger = null, fetchImpl = globalThis.fetch } = {}) {
  const settings = config?.embeddings ?? {};
  const enabled = settings.enabled === true && Boolean(settings.apiKey);
  const model = settings.model || DEFAULTS.model;
  const baseUrl = (settings.baseUrl || DEFAULTS.baseUrl).replace(/\/+$/, '');
  const dimensions = settings.dimensions || DEFAULTS.dimensions;
  const timeoutMs = settings.timeoutMs ?? 15000;
  const batchSize = DEFAULTS.batchSize;
  // A question is embedded once per distinct wording. Repeating the same
  // search (the UI does it on a scope change) must not spend another call.
  const queryCache = new Map();
  const QUERY_CACHE_MAX = 256;

  async function request(path, body) {
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:${path}?key=${encodeURIComponent(settings.apiKey)}`;
    let lastError = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
          const retryable = response.status === 429 || response.status >= 500;
          const error = new Error(`Embedding provider answered ${response.status}.`);
          error.retryable = retryable;
          throw error;
        }
        return await response.json();
      } catch (err) {
        lastError = err;
        if (err?.name === 'TimeoutError' || err?.name === 'AbortError') break;
        const network = err instanceof TypeError;
        if (!(err?.retryable || network) || attempt === 2) break;
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
      }
    }
    // A provider outage is expected on a free tier. It must not break a search
    // or an upload, so the caller gets null and stays on BM25.
    logger?.warn('embedding request failed', { reason: lastError?.message ?? 'unknown' });
    return null;
  }

  function toVectors(payload, expected) {
    const list = Array.isArray(payload?.embeddings) ? payload.embeddings : [];
    if (list.length !== expected) return null;
    const vectors = list.map((item) => (Array.isArray(item?.values) ? item.values.map(Number) : null));
    return vectors.every((vector) => vector && vector.length > 0) ? vectors : null;
  }

  return {
    enabled,
    model,
    dimensions,
    /** True when this instance can produce vectors at all. */
    async embedDocuments(texts) {
      if (!enabled || !Array.isArray(texts) || texts.length === 0) return null;
      const output = [];
      for (let start = 0; start < texts.length; start += batchSize) {
        const slice = texts.slice(start, start + batchSize).map(clip);
        const payload = await request('batchEmbedContents', {
          requests: slice.map((text) => ({
            model: `models/${model}`,
            content: { parts: [{ text }] },
            taskType: 'RETRIEVAL_DOCUMENT',
            outputDimensionality: dimensions,
          })),
        });
        const vectors = payload ? toVectors(payload, slice.length) : null;
        if (!vectors) return output.length > 0 ? output : null;
        output.push(...vectors);
      }
      return output;
    },

    async embedQuery(text) {
      if (!enabled) return null;
      const key = clip(text);
      if (queryCache.has(key)) return queryCache.get(key);
      const payload = await request('embedContent', {
        model: `models/${model}`,
        content: { parts: [{ text: clip(text) }] },
        taskType: 'RETRIEVAL_QUERY',
        outputDimensionality: dimensions,
      });
      const values = payload?.embedding?.values;
      if (!Array.isArray(values) || values.length === 0) return null;
      const vector = values.map(Number);
      if (queryCache.size >= QUERY_CACHE_MAX) queryCache.delete(queryCache.keys().next().value);
      queryCache.set(key, vector);
      return vector;
    },
  };
}

export default createEmbedder;
