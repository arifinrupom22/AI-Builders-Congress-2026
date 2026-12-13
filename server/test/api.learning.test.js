/**
 * Personalised learning tests: profile, revision topics, evidence-based mastery
 * and analytics. Every figure must trace back to a real attempt or rating; thin
 * evidence must stay "not enough", and one learner must never read another's
 * profile or evidence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

const NOTES = `A relational database is a collection of data organised as tables with rows and columns and related by keys.

Normalisation is the process of organising tables and columns to minimise data redundancy and dependency.

An index is a data structure that speeds up the retrieval of rows at the cost of extra storage and slower writes.

A transaction is a unit of work that is either committed in full or rolled back entirely.

A foreign key is a column that references the primary key of another table and enforces referential integrity.

The primary key is a column or set of columns that uniquely identifies each row in a table.`;

async function seed(h, learnerId = 'test-learner') {
  const res = await h.api.upload('databases.txt', Buffer.from(NOTES, 'utf8'), {
    mimeType: 'text/plain',
    learnerId,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
}

async function submit(h, { quizId, correct, learnerId = 'test-learner' }) {
  const quiz = await h.store.getQuiz(quizId, learnerId);
  const answers = quiz.questions.map((question) =>
    correct ? question.answerIndex : (question.answerIndex + 1) % question.options.length,
  );
  const res = await h.api.post(`/api/quiz/${quizId}/submit`, { answers }, learnerId);
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

async function quiz(h, { questionCount = 4, learnerId = 'test-learner' } = {}) {
  const res = await h.api.post('/api/quiz/generate', { questionCount }, learnerId);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.quiz.id;
}

test('learning profile: defaults for a new learner, saved preferences, isolated per learner', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const empty = await h.api.get('/api/learning/profile');
  assert.equal(empty.status, 200);
  assert.equal(empty.body.profile.hasProfile, false);
  assert.deepEqual(empty.body.profile.subjects, []);
  assert.equal(empty.body.profile.minutesPerDay, 40);
  assert.equal(empty.body.profile.daysPerWeek, 5);

  const saved = await h.api.put('/api/learning/profile', {
    subjects: ['Biology', 'Chemistry'],
    goals: 'Pass the end-of-term exam',
    examDate: '2027-01-20',
    minutesPerDay: 60,
    daysPerWeek: 4,
    language: 'en',
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.profile.hasProfile, true);
  assert.deepEqual(saved.body.profile.subjects, ['Biology', 'Chemistry']);
  assert.equal(saved.body.profile.examDate, '2027-01-20');

  const other = await h.api.get('/api/learning/profile', 'learner-b');
  assert.equal(other.body.profile.hasProfile, false);
  assert.deepEqual(other.body.profile.subjects, []);

  const invalid = await h.api.put('/api/learning/profile', { minutesPerDay: 5 });
  assert.equal(invalid.status, 400);
  const past = await h.api.put('/api/learning/profile', { examDate: '2020-01-01' });
  assert.equal(past.status, 400);
});

test('learning profile: saving preferences does not erase marked focus topics', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const marked = await h.api.post('/api/learning/revision/focus', { topic: 'Osmosis', action: 'add' });
  assert.equal(marked.status, 200, JSON.stringify(marked.body));
  assert.ok(marked.body.topics.some((entry) => entry.topic === 'Osmosis' && entry.focus));

  await h.api.put('/api/learning/profile', { subjects: ['Biology'], minutesPerDay: 30 });
  const profile = (await h.api.get('/api/learning/profile')).body.profile;
  assert.deepEqual(profile.focusTopics.map((entry) => entry.topic), ['Osmosis']);

  const removed = await h.api.post('/api/learning/revision/focus', {
    topic: 'Osmosis',
    action: 'remove',
  });
  assert.equal(removed.body.profile.focusTopics.length, 0);
  assert.equal(removed.body.topics.some((entry) => entry.topic === 'Osmosis'), false);
});

test('revision: a new learner gets no invented due or mastered topics', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const res = await h.api.get('/api/learning/revision');
  assert.equal(res.status, 200);
  assert.equal(res.body.counts.dueCards, 0);
  assert.equal(res.body.counts.mastered, 0);
  assert.equal(res.body.counts.needsRevision, 0);
  assert.deepEqual(res.body.topics, []);
  assert.match(res.body.disclaimer, /not a guarantee/);
  assert.match(res.body.scheduleNote, /own flashcard ratings/);
});

test('revision: weak quiz evidence becomes a readable revision reason, with sources', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h);
  const id = await quiz(h);
  await submit(h, { quizId: id, correct: false });

  const res = await h.api.get('/api/learning/revision');
  assert.equal(res.status, 200);
  assert.ok(res.body.topics.length > 0);
  const topic = res.body.topics[0];
  assert.equal(topic.state, 'needs_revision');
  assert.equal(topic.quiz.answered, 4);
  assert.equal(topic.quiz.correct, 0);
  assert.match(topic.reason, /0 of 4/);
  assert.match(topic.reason, /below the 80% revision line/);
  assert.ok(topic.sources.length > 0, 'a revision topic must point back to the material');
  assert.ok(topic.action.href.startsWith('/quiz?'));
});

test('analytics: verified accuracy is quiz-only, mastery is labelled as evidence', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h);
  const id = await quiz(h, { questionCount: 4 });
  await submit(h, { quizId: id, correct: false });

  const res = await h.api.get('/api/learning/analytics');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.verified.questionsAnswered, 4);
  assert.equal(res.body.verified.correct ?? res.body.verified.questionsCorrect, 0);
  assert.equal(res.body.verified.accuracy, 0);
  assert.equal(res.body.verified.label, 'Verified quiz performance');
  assert.equal(res.body.mastery.counts.mastered, 0);
  assert.ok(res.body.mastery.counts.needsRevision >= 1);
  assert.match(res.body.mastery.definition, /practice record/);
  assert.match(res.body.disclaimer, /not verified knowledge/);
});

test('analytics: repeated mistakes are counted from the same question missed twice', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h);
  const id = await quiz(h, { questionCount: 3 });
  await submit(h, { quizId: id, correct: false });
  await submit(h, { quizId: id, correct: false });

  const res = await h.api.get('/api/learning/analytics');
  assert.ok(res.body.repeatedMistakes.length > 0);
  assert.ok(res.body.repeatedMistakes.every((mistake) => mistake.wrong >= 2));
  assert.ok(res.body.repeatedMistakes[0].prompt.length > 0);
});

test('mastery: a strong record needs multiple quizzes and enough answers', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h);

  const first = await quiz(h, { questionCount: 4 });
  const second = await quiz(h, { questionCount: 4 });
  await submit(h, { quizId: first, correct: true });
  await submit(h, { quizId: second, correct: true });

  const res = await h.api.get('/api/learning/analytics');
  const mastered = res.body.topics.filter((entry) => entry.state === 'mastered');
  assert.equal(mastered.length, 1, JSON.stringify(res.body.topics));
  assert.match(mastered[0].reason, /practice record, not a guarantee/);
  assert.ok(res.body.mastery.counts.mastered >= 1);
  assert.match(res.body.mastery.definition, /not guaranteed knowledge/);
});

test('isolation: profiles, focus marks, revision and analytics never cross learners', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h, 'learner-a');
  const id = await quiz(h, { learnerId: 'learner-a' });
  await submit(h, { quizId: id, correct: false, learnerId: 'learner-a' });
  await h.api.post('/api/learning/revision/focus', { topic: 'Osmosis', action: 'add' }, 'learner-a');

  const b = await h.api.get('/api/learning/revision', 'learner-b');
  assert.deepEqual(b.body.topics, []);
  assert.equal(b.body.counts.dueCards, 0);
  const bAnalytics = await h.api.get('/api/learning/analytics', 'learner-b');
  assert.equal(bAnalytics.body.verified.questionsAnswered, 0);
  assert.equal(bAnalytics.body.verified.accuracy, null);
  assert.deepEqual(bAnalytics.body.repeatedMistakes, []);

  const a = await h.api.get('/api/learning/analytics', 'learner-a');
  assert.equal(a.body.verified.questionsAnswered, 4);
  assert.equal(a.body.learningProfile.focusTopics.length, 1);
});
