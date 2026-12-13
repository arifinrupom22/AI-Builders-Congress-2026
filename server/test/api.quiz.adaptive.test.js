/**
 * Adaptive quiz tests: difficulty follows recorded performance, challenge sets
 * carry all three supported formats, and every generated question still cites a
 * real passage from the learner's own material.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

const MATERIAL = `A relational database is a collection of data organised as tables with rows and columns and related by keys.

Normalisation is the process of organising tables and columns to minimise data redundancy and dependency.

An index is a data structure that speeds up the retrieval of rows at the cost of extra storage and slower writes.

A transaction is a unit of work that is either committed in full or rolled back entirely.

A foreign key is a column that references the primary key of another table and enforces referential integrity.

The primary key is a column or set of columns that uniquely identifies each row in a table.`;

async function setup(t) {
  const h = await createHarness();
  t.after(() => h.close());
  const upload = await h.api.upload('databases.txt', Buffer.from(MATERIAL, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  return h;
}

async function generate(h, body = {}) {
  const res = await h.api.post('/api/quiz/generate', { questionCount: 6, ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

test('adaptive: no history starts at foundation and says why', async (t) => {
  const h = await setup(t);
  const body = await generate(h);
  assert.equal(body.difficulty, 'foundation');
  assert.match(body.difficultyReason, /No quiz evidence/);
  assert.ok(body.quiz.questions.every((question) => question.type === 'mcq'));
});

test('adaptive: low accuracy keeps practice at foundation', async (t) => {
  const h = await setup(t);
  const first = await generate(h, { questionCount: 4 });
  const stored = await h.store.getQuiz(first.quiz.id, 'test-learner');
  const wrong = stored.questions.map((question) => (question.answerIndex + 1) % question.options.length);
  await h.api.post(`/api/quiz/${first.quiz.id}/submit`, { answers: wrong });

  const next = await generate(h, { questionCount: 4 });
  assert.equal(next.difficulty, 'foundation');
  assert.match(next.difficultyReason, /0 of 4|foundation/);
});

test('adaptive: a strong record unlocks challenge with all three question formats', async (t) => {
  const h = await setup(t);
  for (let i = 0; i < 2; i += 1) {
    const created = await generate(h, { questionCount: 4 });
    const stored = await h.store.getQuiz(created.quiz.id, 'test-learner');
    const answers = stored.questions.map((question) => question.answerIndex);
    const submitted = await h.api.post(`/api/quiz/${created.quiz.id}/submit`, { answers });
    assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  }

  const challenge = await generate(h, { questionCount: 6 });
  assert.equal(challenge.difficulty, 'challenge');
  const types = new Set(challenge.quiz.questions.map((question) => question.type));
  assert.deepEqual([...types].sort(), ['mcq', 'short_answer', 'true_false']);
  assert.ok(challenge.quiz.questions.every((question) => question.sourceDocument === 'databases.txt'));
  assert.ok(challenge.quiz.questions.every((question) => question.sourcePage >= 1));
  // The accepted short answer must never be sent before submission.
  assert.doesNotMatch(JSON.stringify(challenge.quiz), /acceptedAnswers|answerIndex|explanation/);
});

test('adaptive: short answers are scored exactly, with case and punctuation tolerated', async (t) => {
  const h = await setup(t);
  const created = await generate(h, { questionCount: 6, difficulty: 'challenge' });
  const stored = await h.store.getQuiz(created.quiz.id, 'test-learner');
  const answers = stored.questions.map((question) => {
    if (question.type === 'short_answer') {
      return question.acceptedAnswers[0].toUpperCase().replace(/\s+/g, ' ') + '!';
    }
    if (question.type === 'true_false') return question.answerIndex;
    return question.answerIndex;
  });
  const submitted = await h.api.post(`/api/quiz/${created.quiz.id}/submit`, { answers });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  const shortResults = submitted.body.results.filter((result) => result.type === 'short_answer');
  assert.ok(shortResults.length > 0, 'challenge set must contain a short answer');
  assert.ok(shortResults.every((result) => result.correct));
  assert.ok(shortResults.every((result) => result.acceptedAnswer));
  assert.equal(submitted.body.score.correctCount, stored.questions.length);

  const skipped = await h.api.post(`/api/quiz/${created.quiz.id}/submit`, {
    answers: stored.questions.map((question) => (question.type === 'short_answer' ? '   ' : null)),
  });
  assert.equal(skipped.status, 200);
  assert.equal(skipped.body.score.answeredCount, 0);
  assert.equal(skipped.body.score.percent, 0);
});

test('adaptive: an explicit difficulty is respected and recorded', async (t) => {
  const h = await setup(t);
  const standard = await generate(h, { questionCount: 4, difficulty: 'standard' });
  assert.equal(standard.difficulty, 'standard');
  assert.ok(standard.quiz.questions.every((question) => question.type === 'mcq'));
  const invalid = await h.api.post('/api/quiz/generate', { difficulty: 'impossible' });
  assert.equal(invalid.status, 400);
});
