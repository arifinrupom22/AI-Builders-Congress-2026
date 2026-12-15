/**
 * Conversation persistence and isolation.
 *
 * Three conversations, different topics and different material, then a reload
 * of each. A stored conversation must come back with its own messages, mode and
 * material ids, and a follow-up in one must never appear in another.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

const BIOLOGY =
  'Photosynthesis converts light energy into chemical energy stored in glucose. Chlorophyll absorbs light in the chloroplast.';
const DATABASES =
  'A transaction groups several operations into one unit of work. Isolation decides how concurrent transactions may overlap.';

async function seed(h, name, text) {
  const res = await h.api.upload(name, Buffer.from(text, 'utf8'), { mimeType: 'text/plain' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.material;
}

test('three conversations keep their own messages, mode and material', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await seed(h, 'biology.txt', BIOLOGY);
  const databases = await seed(h, 'databases.txt', DATABASES);

  const first = await h.api.post('/api/chat', {
    question: 'What does photosynthesis make?',
    materialIds: [biology.id],
    scope: 'selected',
    mode: 'key_points',
  });
  const second = await h.api.post('/api/chat', {
    question: 'What is a transaction?',
    materialIds: [databases.id],
    scope: 'selected',
    mode: 'simple',
  });
  const third = await h.api.post('/api/chat', {
    question: 'What is a variable in programming?',
    scope: 'general',
    mode: 'step_by_step',
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(third.status, 200, JSON.stringify(third.body));

  // A follow-up in the second conversation must not touch the first.
  const followUp = await h.api.post('/api/chat', {
    question: 'Explain that more simply.',
    sessionId: second.body.sessionId,
  });
  assert.equal(followUp.status, 200, JSON.stringify(followUp.body));
  assert.equal(followUp.body.sessionId, second.body.sessionId);

  const list = await h.api.get('/api/chat/sessions');
  assert.equal(list.body.sessions.length, 3);
  assert.equal(new Set(list.body.sessions.map((session) => session.id)).size, 3);
  const titles = list.body.sessions.map((session) => session.title.toLowerCase());
  assert.ok(titles.some((title) => title.includes('photosynthesis')));
  assert.ok(titles.some((title) => title.includes('transaction')));
  assert.ok(titles.some((title) => title.includes('variable')));

  const one = await h.api.get(`/api/chat/sessions/${first.body.sessionId}`);
  const two = await h.api.get(`/api/chat/sessions/${second.body.sessionId}`);
  const three = await h.api.get(`/api/chat/sessions/${third.body.sessionId}`);

  assert.equal(one.body.session.messages.length, 2, 'the first conversation still has one turn');
  assert.equal(two.body.session.messages.length, 4, 'the second conversation has its follow-up');
  assert.equal(three.body.session.messages.length, 2);

  assert.deepEqual(one.body.session.messages[0].materialIds, [biology.id]);
  assert.equal(one.body.session.messages[0].mode, 'key_points');
  assert.equal(one.body.session.messages[0].scope, 'selected');
  assert.ok(
    one.body.session.messages[1].citations.every((citation) => citation.documentName === 'biology.txt'),
    'the first conversation cites only its own document',
  );

  assert.deepEqual(two.body.session.messages[0].materialIds, [databases.id]);
  assert.equal(two.body.session.messages[0].mode, 'simple');
  assert.ok(
    two.body.session.messages[1].citations.every((citation) => citation.documentName === 'databases.txt'),
    'the second conversation cites only its own document',
  );

  assert.equal(three.body.session.messages[0].scope, 'general');
  assert.equal(three.body.session.messages[0].materialIds, null);

  // Reopening one conversation after the others were used must not leak text.
  assert.equal(one.body.session.messages.some((message) => /transaction/i.test(message.content)), false);
  assert.equal(two.body.session.messages.some((message) => /photosynthesis/i.test(message.content)), false);
});

test('renaming one conversation changes only its title', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const first = await h.api.post('/api/chat', { question: 'What is a variable?', scope: 'general' });
  const second = await h.api.post('/api/chat', { question: 'What is a loop?', scope: 'general' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(second.status, 200, JSON.stringify(second.body));

  const before = (await h.api.get('/api/chat/sessions')).body.sessions;
  const secondTitle = before.find((session) => session.id === second.body.sessionId).title;

  const renamed = await h.api.patch(`/api/chat/sessions/${first.body.sessionId}`, {
    title: 'Variables revision',
  });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));

  const after = (await h.api.get('/api/chat/sessions')).body.sessions;
  assert.equal(after.find((session) => session.id === first.body.sessionId).title, 'Variables revision');
  assert.equal(
    after.find((session) => session.id === second.body.sessionId).title,
    secondTitle,
    'the other conversation keeps its own title',
  );

  // The renamed conversation still holds exactly its own two messages.
  const reopened = await h.api.get(`/api/chat/sessions/${first.body.sessionId}`);
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.session.messages.length, 2);
  assert.equal(reopened.body.session.messages[0].content, 'What is a variable?');
});

test('deleting one conversation leaves the others and their messages intact', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const keep = await h.api.post('/api/chat', { question: 'What is photosynthesis?', scope: 'general' });
  const remove = await h.api.post('/api/chat', { question: 'What is a transaction?', scope: 'general' });
  assert.equal(keep.status, 200);
  assert.equal(remove.status, 200);

  const deleted = await h.api.del(`/api/chat/sessions/${remove.body.sessionId}`);
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));

  const list = (await h.api.get('/api/chat/sessions')).body.sessions;
  assert.deepEqual(list.map((session) => session.id), [keep.body.sessionId]);

  const gone = await h.api.get(`/api/chat/sessions/${remove.body.sessionId}`);
  assert.equal(gone.status, 404);

  const still = await h.api.get(`/api/chat/sessions/${keep.body.sessionId}`);
  assert.equal(still.status, 200);
  assert.equal(still.body.session.messages.length, 2);
  assert.equal(still.body.session.messages[0].content, 'What is photosynthesis?');
});
