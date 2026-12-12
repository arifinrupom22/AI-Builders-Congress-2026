/**
 * Model JSON: the three ways a structured reply breaks.
 *
 * Quiz, flashcards, summary, learning path and the studio all depend on a model
 * returning an object. Models add prose, wrap the object in a fence, or stop
 * early at their output cap. These tests pin the recovery for each case, and
 * pin the refusal: text with no object is not turned into one.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelJson } from '../src/ai/modelJson.js';

test('a clean object parses unchanged', () => {
  assert.deepEqual(parseModelJson('{"cards":[{"question":"Q","answer":"A"}]}'), {
    cards: [{ question: 'Q', answer: 'A' }],
  });
});

test('an object inside prose or a code fence is found', () => {
  const prose = 'Sure! Here are your cards:\n```json\n{"cards":[{"question":"Q","answer":"A"}]}\n```\nGood luck.';
  assert.deepEqual(parseModelJson(prose), { cards: [{ question: 'Q', answer: 'A' }] });
  assert.deepEqual(parseModelJson('Here you go: {"cards":[]} — done'), { cards: [] });
});

test('a trailing comma is removed', () => {
  assert.deepEqual(parseModelJson('{"cards":[{"question":"Q","answer":"A"},]}'), {
    cards: [{ question: 'Q', answer: 'A' }],
  });
});

test('a reply cut off at the output cap keeps its complete members', () => {
  const cut = '{"questions":[{"prompt":"One","options":["a","b","c","d"],"answerIndex":0,"explanation":"x","sourceIds":["S1"]},{"prompt":"Two","options":["a","b","c","d"],"answerIndex":1,"explanation":"y","sourceIds":["S1"]},{"prompt":"Thr';
  const parsed = parseModelJson(cut);
  assert.ok(parsed, 'a truncated reply should still parse');
  // Every complete question survives. A closing brace is appended to the
  // partial trailing member, and the caller's schema then rejects it because it
  // carries no options - so the student never sees half a question.
  assert.equal(parsed.questions[0].prompt, 'One');
  assert.equal(parsed.questions[1].prompt, 'Two');
  assert.equal(parsed.questions[1].answerIndex, 1);
  const complete = parsed.questions.filter((q) => Array.isArray(q.options) && q.options.length === 4);
  assert.equal(complete.length, 2);
});

test('a cut-off string value is closed, not dropped', () => {
  const parsed = parseModelJson('{"summary":"Photosynthesis is the process by which');
  assert.deepEqual(parsed, { summary: 'Photosynthesis is the process by which' });
});

test('braces inside a string do not confuse the scan', () => {
  assert.deepEqual(parseModelJson('{"q":"what does {x} mean?","a":"a set"}'), {
    q: 'what does {x} mean?',
    a: 'a set',
  });
});

test('text with no object returns null rather than a guess', () => {
  assert.equal(parseModelJson('I could not answer that.'), null);
  assert.equal(parseModelJson(''), null);
  assert.equal(parseModelJson(null), null);
});
