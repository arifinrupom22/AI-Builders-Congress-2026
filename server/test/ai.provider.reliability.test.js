/**
 * Provider reliability under the failures seen in the development logs:
 * HTTP 429 rate limits, 502 upstream errors, timeouts and empty responses.
 *
 * Every test stubs fetch, so no network is used and no quota is spent. The
 * rules under test:
 *   - a rate-limited provider is not retried; the fallback answers instead,
 *   - a rate-limited provider is skipped for its Retry-After window,
 *   - a 502 is retried a bounded number of times, then the fallback answers,
 *   - a timeout prefers the fallback over a repeated wait,
 *   - an empty response is retried, then the fallback answers,
 *   - a total failure reaches the caller with a useful, key-free message.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProvider, AiProviderError } from '../src/ai/provider.js';

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function answer(content) {
  return jsonResponse({
    choices: [{ message: { role: 'assistant', content } }],
    usage: { total_tokens: 12 },
  });
}

function truncated(content) {
  return jsonResponse({
    choices: [{ message: { role: 'assistant', content }, finish_reason: 'length' }],
  });
}

function primaryConfig(overrides = {}) {
  return {
    configured: true,
    providerId: 'groq',
    label: 'Groq',
    baseUrl: 'https://primary.test/v1',
    apiKey: 'primary-key',
    model: 'model-a',
    timeoutMs: 2000,
    fallbacks: [fallbackSlot()],
    ...overrides,
  };
}

function fallbackSlot(overrides = {}) {
  return {
    configured: true,
    providerId: 'gemini',
    label: 'Google AI Studio (Gemini)',
    baseUrl: 'https://fallback.test/v1',
    apiKey: 'fallback-key',
    model: 'gemini-2.5-flash',
    timeoutMs: 2000,
    ...overrides,
  };
}

function stubFetch(t, handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    return handler(calls[calls.length - 1], calls.length);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

const messages = [{ role: 'user', content: 'explain an actuator' }];

test('a 429 falls through to the fallback without retrying the rate-limited provider', async (t) => {
  const calls = stubFetch(t, (call) =>
    call.url.startsWith('https://primary.test')
      ? jsonResponse({ error: 'rate limited' }, 429, { 'retry-after': '30' })
      : answer('from the fallback'),
  );
  const provider = createProvider(primaryConfig());

  const reply = await provider.chat({ messages });
  assert.equal(reply.content, 'from the fallback');
  assert.equal(reply.providerId, 'gemini');
  const primaryCalls = calls.filter((c) => c.url.startsWith('https://primary.test'));
  assert.equal(primaryCalls.length, 1, '429 must not be retried within the provider');
});

test('a rate-limited provider is skipped during its Retry-After window', async (t) => {
  const calls = stubFetch(t, (call) =>
    call.url.startsWith('https://primary.test')
      ? jsonResponse({ error: 'rate limited' }, 429, { 'retry-after': '30' })
      : answer('from the fallback'),
  );
  const provider = createProvider(primaryConfig());

  await provider.chat({ messages });
  await provider.chat({ messages });

  const primaryCalls = calls.filter((c) => c.url.startsWith('https://primary.test'));
  assert.equal(primaryCalls.length, 1, 'the second call must not touch the rate-limited provider again');
  assert.equal(calls.filter((c) => c.url.startsWith('https://fallback.test')).length, 2);
});

test('a 502 is retried, then the fallback answers', async (t) => {
  const calls = stubFetch(t, (call) =>
    call.url.startsWith('https://primary.test')
      ? jsonResponse({ error: 'bad gateway' }, 502)
      : answer('from the fallback'),
  );
  const provider = createProvider(primaryConfig());

  const reply = await provider.chat({ messages });
  assert.equal(reply.content, 'from the fallback');
  assert.equal(reply.providerId, 'gemini');
  const primaryCalls = calls.filter((c) => c.url.startsWith('https://primary.test'));
  assert.ok(primaryCalls.length >= 2, 'a 502 is retryable');
  assert.equal(calls.at(-1).url.startsWith('https://fallback.test'), true);
});

test('a timeout moves to the fallback instead of waiting again', async (t) => {
  const calls = stubFetch(t, (call) => {
    if (call.url.startsWith('https://primary.test')) {
      const err = new Error('timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    return answer('from the fallback after a timeout');
  });
  const provider = createProvider(primaryConfig());

  const reply = await provider.chat({ messages });
  assert.equal(reply.content, 'from the fallback after a timeout');
  assert.equal(calls.filter((c) => c.url.startsWith('https://primary.test')).length, 1);
});

test('an empty response is retried, then the fallback answers', async (t) => {
  const calls = stubFetch(t, (call) =>
    call.url.startsWith('https://primary.test')
      ? jsonResponse({ choices: [{ message: { role: 'assistant', content: '' } }] })
      : answer('from the fallback after empty responses'),
  );
  const provider = createProvider(primaryConfig());

  const reply = await provider.chat({ messages });
  assert.equal(reply.content, 'from the fallback after empty responses');
  assert.ok(calls.filter((c) => c.url.startsWith('https://primary.test')).length >= 2);
});

test('an incomplete fragment after every retry is rejected and the fallback answers', async (t) => {
  const calls = stubFetch(t, (call) =>
    call.url.startsWith('https://primary.test')
      ? truncated('In')
      : answer('A choke input filter uses a series inductor to smooth current changes.'),
  );
  const provider = createProvider(primaryConfig());

  const reply = await provider.chat({ messages, maxTokens: 40 });
  assert.equal(reply.providerId, 'gemini');
  assert.match(reply.content, /^A choke input filter/);
  assert.doesNotMatch(reply.content, /^In$/);
  assert.equal(calls.filter((call) => call.url.startsWith('https://primary.test')).length, 3);
  assert.equal(calls.filter((call) => call.url.startsWith('https://fallback.test')).length, 1);
});

test('when every provider fails the caller gets an honest, key-free error', async (t) => {
  stubFetch(t, () => jsonResponse({ error: 'down' }, 502));
  const provider = createProvider(primaryConfig());

  await assert.rejects(
    () => provider.chat({ messages }),
    (err) => {
      assert.ok(err instanceof AiProviderError);
      assert.equal(err.code, 'ai_provider_error');
      const text = JSON.stringify({ message: err.message, code: err.code });
      assert.equal(text.includes('primary-key'), false);
      assert.equal(text.includes('fallback-key'), false);
      return true;
    },
  );
});
