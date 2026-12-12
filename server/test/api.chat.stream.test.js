/**
 * Streaming AI Teacher route (POST /api/chat/stream).
 *
 * The route exists so the student sees the answer while the model writes it.
 * The text is only a draft until the verified answer arrives, so these tests
 * pin three things:
 *   1. the event order: status, then delta as the model writes, then done,
 *   2. `done` carries the verified answer, not the raw draft,
 *   3. a failure is reported as an error event, and a bad request is still a
 *      normal JSON 400 (it happens before the stream headers are sent).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chatRouter } from '../src/routes/chat.js';
import { createHarness } from './helpers/harness.js';

/** Parse an SSE body into [{event, data}]. */
function parseEvents(raw) {
  const events = [];
  for (const block of raw.split('\n\n')) {
    const lines = block.split('\n');
    let event = null;
    const data = [];
    for (const line of lines) {
      if (line.startsWith('event: ')) event = line.slice(7).trim();
      else if (line.startsWith('data: ')) data.push(line.slice(6));
    }
    if (event) events.push({ event, data: data.length ? JSON.parse(data.join('\n')) : null });
  }
  return events;
}

/** A store with only the calls the chat route makes. */
function fakeStore() {
  let counter = 0;
  const sessions = new Map();
  return {
    sessions,
    async createSession(learnerId) {
      counter += 1;
      const session = { id: `session-${counter}`, learnerId, messages: [] };
      sessions.set(session.id, session);
      return session;
    },
    async getSession(id) {
      return sessions.get(id) ?? null;
    },
    async appendMessages(id, learnerId, messages) {
      sessions.get(id).messages.push(...messages);
    },
  };
}

function makeApp({ teacher, store = fakeStore() }) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.learnerId = 'stream-learner';
    req.log = { info() {}, warn() {}, debug() {}, error() {} };
    next();
  });
  app.use(
    '/api/chat',
    chatRouter({
      store,
      teacher,
      config: { limits: { chatQuestionMaxChars: 2000, maxChatMessagesPerSession: 100 } },
    }),
  );
  app.use((err, _req, res, _next) => {
    res.status(err.status ?? 500).json({ error: { message: err.message, code: err.code ?? 'error' } });
  });
  return { app, store };
}

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}` };
}

async function streamAsk(baseUrl, body = { question: 'What is photosynthesis?' }, learnerId = 'stream-learner') {
  return fetch(`${baseUrl}/api/chat/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-learner-id': learnerId },
    body: JSON.stringify(body),
  });
}

test('stream: status, draft deltas, then the verified answer in done', async (t) => {
  const drafts = ['Photosynthesis ', 'is how plants ', 'store light energy.'];
  const teacher = {
    async answer({ onDelta }) {
      for (const text of drafts) onDelta?.(text);
      return {
        answer: 'Photosynthesis stores light energy as glucose [S1].',
        kind: 'grounded',
        generationMode: 'live',
        provider: { id: 'stub', label: 'Stub', model: 'stub-1' },
        fallback: null,
        citations: [{ id: 'S1', documentName: 'bio.pdf', pageNumber: 1 }],
        warnings: [],
        retrieval: { passes: true },
        provenance: 'verified',
      };
    },
  };
  const { app, store } = makeApp({ teacher });
  const { server, url } = await listen(app);
  t.after(() => server.close());

  const res = await streamAsk(url);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  assert.equal(res.headers.get('x-accel-buffering'), 'no');

  const events = parseEvents(await res.text());
  assert.equal(events[0].event, 'status');

  const deltas = events.filter((entry) => entry.event === 'delta').map((entry) => entry.data.text);
  assert.deepEqual(deltas, drafts, 'every drafted piece must reach the client as it is written');

  const done = events.at(-1);
  assert.equal(done.event, 'done');
  assert.equal(done.data.answer, 'Photosynthesis stores light energy as glucose [S1].');
  assert.notEqual(done.data.answer, drafts.join(''), 'done must be the verified answer, not the draft');
  assert.equal(done.data.citations[0].id, 'S1');
  assert.ok(done.data.sessionId);

  // The stored transcript is the verified answer, so a reload shows the same thing.
  const session = store.sessions.get(done.data.sessionId);
  assert.equal(session.messages.length, 2);
  assert.equal(session.messages[1].content, done.data.answer);
});

test('stream: a failed answer is reported as an error event, not a broken stream', async (t) => {
  const teacher = {
    async answer() {
      const err = new Error('The provider refused the request.');
      err.code = 'ai_provider_error';
      throw err;
    },
  };
  const { app } = makeApp({ teacher });
  const { server, url } = await listen(app);
  t.after(() => server.close());

  const res = await streamAsk(url);
  assert.equal(res.status, 200);
  const events = parseEvents(await res.text());
  const error = events.at(-1);
  assert.equal(error.event, 'error');
  assert.equal(error.data.message, 'The provider refused the request.');
  assert.equal(error.data.code, 'ai_provider_error');
});

test('stream: a bad request is a normal JSON 400 before any stream starts', async (t) => {
  const { app } = makeApp({ teacher: { async answer() { throw new Error('must not be called'); } } });
  const { server, url } = await listen(app);
  t.after(() => server.close());

  const res = await streamAsk(url, { question: '' });
  assert.equal(res.status, 400);
  assert.match(res.headers.get('content-type'), /application\/json/);
  const body = await res.json();
  assert.ok(body.error?.message);
});

test('stream: the real app streams an answer and stores the same verified text', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  await h.api.upload(
    'biology-notes.txt',
    Buffer.from(
      'The Calvin cycle fixes carbon dioxide into glucose using ATP and NADPH.\n\nChlorophyll absorbs light in the blue and red regions.',
      'utf8',
    ),
    { mimeType: 'text/plain' },
  );

  const res = await streamAsk(h.api.baseUrl, { question: 'What does the Calvin cycle do?', mode: 'simple' }, 'test-learner');
  assert.equal(res.status, 200);
  const events = parseEvents(await res.text());
  assert.equal(events[0].event, 'status');
  const done = events.at(-1);
  assert.equal(done.event, 'done');
  assert.equal(done.data.kind, 'grounded');
  assert.match(done.data.answer, /Calvin cycle/);
  assert.ok(done.data.citations.length >= 1);

  const reopened = await h.api.get(`/api/chat/sessions/${done.data.sessionId}`);
  assert.equal(reopened.body.session.messages[1].content, done.data.answer);
});
