/**
 * AI provider client.
 *
 * Every supported provider (Groq, Google AI Studio, OpenRouter, Mistral,
 * Cloudflare Workers AI, or any custom gateway) exposes an OpenAI-compatible
 * `/chat/completions` endpoint, so there is exactly one code path to maintain.
 *
 * Design rules:
 *  - The client is created only when the provider is genuinely configured.
 *    `null` means "offline demo mode", which is a first-class state, not an error.
 *  - Providers are a chain: the primary is tried first and, if it fails, the
 *    configured fallbacks are tried in order. A free tier that rate-limits in
 *    the middle of a demo degrades to the next key instead of to an error.
 *  - We do NOT send `response_format` / tool calls: support varies per provider
 *    and a portable prompt + tolerant parser is more reliable here.
 *  - Retries are limited to genuinely retryable failures (429, 5xx, network).
 *    A 401 or 400 is returned to the caller immediately - retrying a bad key
 *    would just burn free-tier quota.
 *  - Request and response bodies are never logged: they contain coursework.
 */
import config from '../config.js';

export class AiProviderError extends Error {
  constructor(message, { status = 502, code = 'ai_provider_error', retryable = false, providerId = null } = {}) {
    super(message);
    this.name = 'AiProviderError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.providerId = providerId;
  }
}

const RETRY_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const MAX_OUTPUT_TOKENS = 4096;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Output budget for one attempt.
 *
 * Reasoning models (Groq's `gpt-oss`, for example) spend part of the budget on
 * internal reasoning before writing the answer. With a tight cap, a long
 * question in Bangla could use the whole budget thinking and return empty
 * content. Retries therefore widen the budget instead of repeating the same
 * request into the same wall.
 */
function tokenBudget(maxTokens, attempt) {
  if (attempt <= 1) return maxTokens;
  return Math.min(MAX_OUTPUT_TOKENS, Math.round(maxTokens * (1 + 0.75 * (attempt - 1))));
}

/**
 * Remove a provider's inline chain of thought from a completion.
 *
 * Gemini's thinking models emit their planning text inside <thought> blocks in
 * the same string as the answer (Groq's `gpt-oss` puts it in a separate field).
 * That planning quotes the prompt back and sometimes reasons about the student,
 * so it must never reach the UI: only the answer after the closing tag is shown.
 * A response cut off mid-thought leaves an opening tag with no close, and
 * everything after it is reasoning, so it is dropped too.
 */
const THOUGHT_BLOCK = /<thought\b[^>]*>[\s\S]*?<\/thought\s*>/gi;
const OPEN_THOUGHT_BLOCK = /<thought\b[^>]*>[\s\S]*$/i;

/**
 * Drop a half-written tail.
 *
 * When a provider runs out of output budget the last sentence stops in the middle
 * ("... you should now answer: W"). Nothing can finish that line, so the UI gets
 * the answer up to the last complete sentence instead of a broken word.
 */
export function trimIncompleteTail(text) {
  if (typeof text !== 'string' || text.length === 0) return '';
  const trimmed = text.trimEnd();
  // A complete answer ends with sentence punctuation, a closing bracket or a
  // closing markdown emphasis character, or a markdown bullet line it finished.
  if (/[.!?\u0964\u061F\u3002\uFF01\uFF1F:)\]"'*_`]$/.test(trimmed)) return trimmed;
  const lastStop = Math.max(
    trimmed.lastIndexOf('. '),
    trimmed.lastIndexOf('! '),
    trimmed.lastIndexOf('? '),
    trimmed.lastIndexOf('\n'),
  );
  // If the provider stopped before completing its first sentence, there is no
  // safe answer to salvage. Returning a fragment such as "In" makes a failed
  // completion look successful and prevents the chain from trying its fallback.
  if (lastStop <= 0) return '';
  return trimmed.slice(0, lastStop + 1).trimEnd();
}

export function stripReasoning(text) {
  if (typeof text !== 'string' || text.length === 0) return '';
  let out = text.replace(THOUGHT_BLOCK, '');
  if (/<thought\b/i.test(out)) out = out.replace(OPEN_THOUGHT_BLOCK, '');
  return out.trim();
}

function createSingleProvider(slot, logger) {
  const { providerId, baseUrl, apiKey, model, timeoutMs } = slot;
  const endpoint = `${baseUrl}/chat/completions`;
  // A provider that answered 429 is rate-limited. Asking it again on the next
  // call burns the free tier and adds latency, so it is skipped until the
  // provider's own Retry-After (or a conservative default) has passed. The
  // fallback provider still answers in the meantime.
  let rateLimitedUntil = 0;
  let rateLimitMessage = null;
  const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 30_000;
  // Groq's gpt-oss models think before they write and bill that thinking to the
  // same output budget. Low effort keeps answers fast and leaves room for text.
  const reasoningEffort = providerId === 'groq' && /gpt-oss/i.test(model) ? 'low' : null;

  /**
   * How long the provider asked us to wait, in milliseconds.
   *
   * `Retry-After` is either a number of seconds or an HTTP date. An unparseable
   * or missing header falls back to the caller's default.
   */
  function retryAfterMs(response) {
    const raw = response.headers?.get?.('retry-after');
    if (!raw) return null;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
    const date = Date.parse(raw);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
    return null;
  }

  /** One error for every non-2xx answer, so both paths explain it the same way. */
  async function errorFor(response) {
    // Read a bounded slice of the error body for diagnosis, but never log the
    // request. Provider messages are safe to relay for 4xx (they describe the
    // request we made, not the material).
    await response.text().catch(() => '');
    const rateLimited = response.status === 429;
    const wait = rateLimited ? (retryAfterMs(response) ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS) : 0;
    const hint = rateLimited
      ? 'The AI provider rate limit was reached.'
      : response.status === 401 || response.status === 403
        ? 'The AI provider rejected the API key.'
        : response.status === 404
          ? `The AI provider does not recognise the model "${model}".`
          : 'The AI provider returned an error.';
    const error = new AiProviderError(hint, {
      status: rateLimited ? 429 : 502,
      code: rateLimited
        ? 'ai_rate_limited'
        : response.status === 401 || response.status === 403
          ? 'ai_auth_failed'
          : 'ai_provider_error',
      // A rate-limited provider is NOT retried here: the fallback provider is
      // tried instead. Retrying 429 three times is what produced the repeated
      // rate-limit failures in the development logs.
      retryable: rateLimited ? false : RETRY_STATUSES.has(response.status),
      providerId,
    });
    if (rateLimited) {
      rateLimitedUntil = Date.now() + wait;
      rateLimitMessage = hint;
      error.retryAfterMs = wait;
    }
    return error;
  }

  async function once({ messages, temperature, maxTokens, signal }, attempt) {
    // Skip a provider that is still inside its rate-limit window. The chain
    // moves to the next key instead of waiting, so the student is not blocked.
    if (Date.now() < rateLimitedUntil) {
      const wait = rateLimitedUntil - Date.now();
      const error = new AiProviderError(rateLimitMessage ?? 'The AI provider rate limit was reached.', {
        status: 429,
        code: 'ai_rate_limited',
        retryable: false,
        providerId,
      });
      error.retryAfterMs = wait;
      throw error;
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        // OpenRouter asks for these; other providers ignore them.
        'HTTP-Referer': 'https://github.com/niter-parallax/learnsphere-ai',
        'X-Title': 'LearnSphere AI',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: tokenBudget(maxTokens, attempt),
        ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      }),
      signal: combined,
    });

    if (!response.ok) throw await errorFor(response);

    const data = await response.json().catch(() => null);
    const message = data?.choices?.[0]?.message;
    // Some providers separate reasoning from the answer; where they do, the
    // answer is the content field alone. Where they inline it, it is stripped.
    const content = typeof message?.content === 'string' ? message.content : '';
    const answer = stripReasoning(content);
    if (answer.length === 0) {
      throw new AiProviderError('The AI provider returned an empty response.', {
        status: 502,
        code: 'ai_empty_response',
        retryable: true,
        providerId,
      });
    }
    // "length" means the provider stopped at its output cap, so the text stops
    // mid-sentence. The caller widens the budget and asks once more.
    const truncated = data?.choices?.[0]?.finish_reason === 'length';
    return { content: answer, usage: data?.usage ?? null, attempt, truncated };
  }

  /**
   * One streamed completion.
   *
   * The provider speaks the OpenAI SSE dialect: `data: {json}` blocks, each
   * holding a `choices[0].delta.content` fragment, ended by `data: [DONE]`.
   * The full text is accumulated as well as forwarded, because the caller
   * still verifies it (citations, language) before the answer is stored.
   */
  async function streamOnce({ messages, temperature, maxTokens, signal, onDelta }, attempt) {
    if (Date.now() < rateLimitedUntil) {
      const wait = rateLimitedUntil - Date.now();
      const error = new AiProviderError(rateLimitMessage ?? 'The AI provider rate limit was reached.', {
        status: 429,
        code: 'ai_rate_limited',
        retryable: false,
        providerId,
      });
      error.retryAfterMs = wait;
      throw error;
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        accept: 'text/event-stream',
        'HTTP-Referer': 'https://github.com/niter-parallax/learnsphere-ai',
        'X-Title': 'LearnSphere AI',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: tokenBudget(maxTokens, attempt),
        stream: true,
        ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      }),
      signal: combined,
    });

    if (!response.ok) throw await errorFor(response);
    if (!response.body) {
      throw new AiProviderError('The AI provider did not open a live answer stream.', {
        status: 502,
        code: 'ai_stream_unavailable',
        retryable: true,
        providerId,
      });
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let usage = null;
    let finishReason = null;

    // A model that inlines its planning writes it inside <thought> blocks. Those
    // characters must not be shown as the answer while they stream either.
    let inThought = false;
    const emit = (piece) => {
      let text = piece;
      if (inThought) {
        const end = text.indexOf('</thought>');
        if (end === -1) return;
        text = text.slice(end + '</thought>'.length);
        inThought = false;
      }
      const open = text.indexOf('<thought');
      if (open !== -1) {
        text = text.slice(0, open);
        inThought = true;
      }
      if (text.length > 0) onDelta?.(text);
    };

    const consume = (block) => {
      for (const line of block.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let event = null;
        try {
          event = JSON.parse(payload);
        } catch {
          continue;
        }
        const choice = event?.choices?.[0];
        const piece = choice?.delta?.content;
        if (typeof piece === 'string' && piece.length > 0) {
          content += piece;
          emit(piece);
        }
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        if (event?.usage) usage = event.usage;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? '';
      for (const part of parts) consume(part);
    }
    if (buffer.trim()) consume(buffer);

    const answer = stripReasoning(content);
    if (answer.length === 0) {
      throw new AiProviderError('The AI provider returned an empty response.', {
        status: 502,
        code: 'ai_empty_response',
        retryable: true,
        providerId,
      });
    }
    return { content: answer, usage, attempt, truncated: finishReason === 'length' };
  }

  return {
    id: providerId,
    label: slot.label,
    model,

    /**
     * Stream one answer, calling `onDelta` with each new piece of text.
     *
     * A retry is only safe before the first character reached the caller; after
     * that a second attempt would duplicate text in the reader's eyes. So a
     * failure mid-stream is final, and the caller falls back to the stored
     * (verified) answer it already has.
     */
    async stream({ messages, temperature = 0.2, maxTokens = 1400, signal, onDelta } = {}) {
      const maxAttempts = 2;
      let lastError = null;
      let emitted = 0;
      const forward = (text) => {
        emitted += text.length;
        onDelta?.(text);
      };

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const attemptTokens = Math.min(8000, Math.round(maxTokens * (1 + 0.5 * (attempt - 1))));
          return await streamOnce({ messages, temperature, maxTokens: attemptTokens, signal, onDelta: forward }, attempt);
        } catch (err) {
          lastError = err;
          const aborted = err?.name === 'AbortError' || err?.name === 'TimeoutError';
          if (aborted) {
            throw new AiProviderError('The AI provider took too long to respond.', {
              status: 504,
              code: 'ai_timeout',
              retryable: true,
              providerId,
            });
          }
          if (emitted > 0) throw err;
          const isNetwork = err instanceof TypeError;
          const retryable = err instanceof AiProviderError ? err.retryable : isNetwork;
          if (!retryable || attempt === maxAttempts) break;
          await sleep(300 * attempt);
        }
      }

      throw lastError instanceof AiProviderError
        ? lastError
        : new AiProviderError('Could not reach the AI provider.', {
            status: 502,
            code: 'ai_unreachable',
            retryable: true,
            providerId,
          });
    },

    async chat({ messages, temperature = 0.2, maxTokens = 1400, signal } = {}) {
      const maxAttempts = 3;
      let lastError = null;
      let cutShort = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          // Widen the budget on every retry: a structured reply (quiz, deck,
          // diagram) cuts off exactly like prose does, and the same limit would
          // cut it off again for the same reason.
          const attemptTokens = Math.min(8000, Math.round(maxTokens * (1 + 0.5 * (attempt - 1))));
          const result = await once({ messages, temperature, maxTokens: attemptTokens, signal }, attempt);
          if (!result.truncated) return result;
          // A cut-off answer is worth one more try with a wider budget, not a
          // repeated failure, so this does not count as an error.
          cutShort = result;
          if (attempt === maxAttempts) break;
          logger?.warn('ai answer cut short, asking again', { providerId, attempt });
          await sleep(200);
        } catch (err) {
          lastError = err;
          const aborted = err?.name === 'AbortError' || err?.name === 'TimeoutError';
          if (aborted) {
            throw new AiProviderError('The AI provider took too long to respond.', {
              status: 504,
              code: 'ai_timeout',
              retryable: true,
              providerId,
            });
          }
          const isNetwork = err instanceof TypeError; // fetch network failure
          const retryable = err instanceof AiProviderError ? err.retryable : isNetwork;
          if (!retryable || attempt === maxAttempts) break;
          // Exponential backoff with jitter, kept short enough for a UI spinner.
          const delay = Math.min(4000, 400 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);
          logger?.warn('ai provider retry', {
            providerId,
            attempt,
            status: err?.status ?? null,
            code: err?.code ?? null,
            delay,
          });
          await sleep(delay);
        }
      }

      // Still cut short after every attempt: return a clean answer that stops at
      // a whole sentence rather than a broken word.
      if (cutShort) {
        const content = trimIncompleteTail(cutShort.content);
        if (content) return { ...cutShort, content };
        throw new AiProviderError('The AI provider returned only an incomplete answer.', {
          status: 502,
          code: 'ai_incomplete_response',
          retryable: true,
          providerId,
        });
      }

      throw lastError instanceof AiProviderError
        ? lastError
        : new AiProviderError('Could not reach the AI provider.', {
            status: 502,
            code: 'ai_unreachable',
            retryable: true,
            providerId,
          });
    },
  };
}

/**
 * The provider chain.
 *
 * `chat()` returns the first successful answer, tagged with the provider that
 * produced it (`providerId`, `providerLabel`), so the transcript and the logs
 * say which key was used. If every provider fails, the last error is thrown -
 * the caller (the teacher, quiz generator, ...) already knows how to degrade to
 * the deterministic local answer and say what broke.
 */
export function createProvider(aiConfig = config.ai, logger = null) {
  if (!aiConfig.configured) return null;

  const slots = [aiConfig, ...(aiConfig.fallbacks ?? [])].filter((slot) => slot?.configured);
  const clients = slots.map((slot) => createSingleProvider(slot, logger));
  const primary = clients[0];

  return {
    id: primary.id,
    label: primary.label,
    model: primary.model,
    /** Every provider in the chain, primary first. No keys. */
    providers: clients.map((client) => ({ id: client.id, label: client.label, model: client.model })),

    /**
     * Stream from the first provider that opens a stream. A provider that fails
     * before writing anything hands over to the next one; once text has reached
     * the reader, switching would splice two answers together, so the error is
     * returned instead.
     */
    async stream(args = {}) {
      let lastError = null;
      let emitted = 0;
      const onDelta = args.onDelta
        ? (text) => {
            emitted += text.length;
            args.onDelta(text);
          }
        : null;

      for (let index = 0; index < clients.length; index += 1) {
        const client = clients[index];
        try {
          const result = await client.stream({ ...args, onDelta });
          return { ...result, providerId: client.id, providerLabel: client.label };
        } catch (err) {
          lastError = err;
          if (args.signal?.aborted || emitted > 0) throw err;
          if (index < clients.length - 1) {
            logger?.warn('ai stream unavailable, trying the next provider', {
              providerId: client.id,
              code: err?.code ?? null,
              status: err?.status ?? null,
            });
          }
        }
      }

      throw lastError;
    },

    async chat(args = {}) {
      let lastError = null;

      for (let index = 0; index < clients.length; index += 1) {
        const client = clients[index];
        try {
          const result = await client.chat(args);
          if (index > 0) {
            logger?.info('answer served by fallback provider', {
              providerId: client.id,
              skipped: clients.slice(0, index).map((c) => c.id),
            });
          }
          return { ...result, providerId: client.id, providerLabel: client.label };
        } catch (err) {
          lastError = err;
          // The browser went away: stop trying, this is not a provider fault.
          if (args.signal?.aborted) throw err;
          if (index < clients.length - 1) {
            logger?.warn('ai provider unavailable, trying the next provider', {
              providerId: client.id,
              code: err?.code ?? null,
              status: err?.status ?? null,
            });
          }
        }
      }

      throw lastError;
    },
  };
}

export default createProvider;
