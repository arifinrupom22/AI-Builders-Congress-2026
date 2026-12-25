/**
 * Multi-part question regression tests.
 *
 * These reproduce the q21 failure: a two-part question whose rarer term
 * dominates the IDF-weighted coverage gate, so a passage that answers the
 * other part is rejected. The fix splits the question and searches each part
 * with the SAME thresholds, then merges the evidence. Tests cover Bangla,
 * English, Banglish, and a partially supported question.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from './helpers/harness.js';
import { ingestMaterial } from '../src/documents/ingest.js';
import { splitMultiPartQuestion, findMissingMultiPartParts } from '../src/ai/multiPart.js';

async function seed(core, learnerId, name, text) {
  const result = await ingestMaterial({
    store: core.store,
    retrieval: core.retrieval,
    config: core.config,
    logger: core.logger,
    learnerId,
    buffer: Buffer.from(text, 'utf8'),
    filename: name,
    mimeType: 'text/plain',
  });
  assert.equal(result.ok, true, `ingest failed for ${name}: ${JSON.stringify(result.error)}`);
  return result;
}

const BANGLA_DOCS = {
  'bangla-process.txt':
    'প্রক্রিয়া হলো চলমান একটি প্রোগ্রাম, যার নিজস্ব মেমরি ও সম্পদ থাকে।\nপ্রতিটি প্রক্রিয়ার একটি পৃথক ঠিকানা স্থান থাকে।',
  'bangla-thread.txt':
    'থ্রেড হলো একটি প্রক্রিয়ার ভেতরের হালকা চলমান একক।\nএকই প্রক্রিয়ার থ্রেডগুলো একই মেমরি ভাগ করে নেয়।',
  'bangla-deadlock.txt':
    'ডেডলক তখন হয় যখন দুই বা তার বেশি প্রক্রিয়া একে অন্যের সম্পদের জন্য চিরকাল অপেক্ষা করে।\nডেডলক এড়াতে সম্পদ ক্রম অনুযায়ী চাওয়া উচিত।',
  'bangla-schedule.txt': 'শিডিউলার ঠিক করে কোন প্রক্রিয়া কখন চলবে।',
};

const ENGLISH_DOCS = {
  'process-definition.txt':
    'A process is a running program that owns its own memory and system resources.\nEvery process has a separate address space and process identifier.',
  'process-states.txt': 'A process can be ready, running or waiting for a resource.',
  'thread-notes.txt': 'A thread is a lighter unit inside a process that shares memory.',
  'deadlock-notes.txt':
    'A deadlock happens when two or more processes wait forever for resources held by each other.\nAvoiding a deadlock requires requesting resources in a fixed order.',
  'scheduling-notes.txt': 'The scheduler decides which process runs at a given time.',
};

test('multi-part splitter: splits compound questions in Bangla, English and Banglish', () => {
  assert.deepEqual(
    splitMultiPartQuestion('প্রক্রিয়া কী এবং ডেডলক কেন হয়?').parts,
    ['প্রক্রিয়া কী?', 'ডেডলক কেন হয়?'],
  );
  assert.deepEqual(
    splitMultiPartQuestion('What is a process and why does deadlock happen?').parts,
    ['What is a process?', 'why does deadlock happen?'],
  );
  assert.deepEqual(
    splitMultiPartQuestion('Process ki ar deadlock keno hoy?').parts,
    ['Process ki?', 'deadlock keno hoy?'],
  );
});

test('missing-part check notices an unanswered component, including when it cites the other passage', () => {
  const parts = [
    { query: 'What is a process?', supported: true, topPassageIds: ['p-process'] },
    { query: 'why does deadlock happen?', supported: true, topPassageIds: ['p-deadlock'] },
  ];
  const partial = findMissingMultiPartParts({
    answerText: 'A process is a running program that owns its own memory [S1].',
    parts,
    citedPassageIds: ['p-process'],
  });
  assert.deepEqual(partial.map((part) => part.query), ['why does deadlock happen?']);

  const complete = findMissingMultiPartParts({
    answerText: 'A process is a running program. A deadlock happens when processes wait forever.',
    parts,
    citedPassageIds: ['p-process', 'p-deadlock'],
  });
  assert.equal(complete.length, 0);

  // A translated answer can cover a part by citing that part's own top passage.
  const translated = findMissingMultiPartParts({
    answerText: 'একটি প্রসেস হলো চলমান প্রোগ্রাম।',
    parts,
    citedPassageIds: ['p-process', 'p-deadlock'],
  });
  assert.equal(translated.length, 0);
});

test('multi-part splitter: leaves single-clause questions intact', () => {
  for (const question of [
    'How do the first and second laws of thermodynamics differ?',
    'Where do the light-dependent reactions take place and what do they produce?',
    'What is normalisation and what does it reduce?',
    'Explain photosynthesis and respiration.',
    'What is the Calvin cycle?',
  ]) {
    assert.equal(splitMultiPartQuestion(question).isMultiPart, false, `wrongly split: ${question}`);
  }
});

test('multi-part Bangla: answers both parts with citations to both passages', async (t) => {
  const core = await createCore();
  t.after(() => core.close());
  for (const [name, text] of Object.entries(BANGLA_DOCS)) {
    await seed(core, 'student-bn', name, text);
  }

  const answer = await core.teacher.answer({
    learnerId: 'student-bn',
    question: 'প্রক্রিয়া কী এবং ডেডলক কেন হয়?',
    mode: 'key_points',
  });

  assert.equal(answer.kind, 'grounded');
  const documents = new Set(answer.citations.map((c) => c.documentName));
  assert.ok(documents.has('bangla-process.txt'), `process passage not cited: ${[...documents]}`);
  assert.ok(documents.has('bangla-deadlock.txt'), `deadlock passage not cited: ${[...documents]}`);
  assert.match(answer.answer, /মেমরি/);
  assert.match(answer.answer, /ডেডলক/);
  assert.equal(answer.retrieval.multiPart.parts.length, 2);
  assert.deepEqual(answer.retrieval.multiPart.partialParts, []);
  assert.equal(answer.warnings.some((w) => w.code === 'partial_material_coverage'), false);
});

test('multi-part English: answers both parts with citations to both passages', async (t) => {
  const core = await createCore();
  t.after(() => core.close());
  for (const [name, text] of Object.entries(ENGLISH_DOCS)) {
    await seed(core, 'student-en', name, text);
  }

  const answer = await core.teacher.answer({
    learnerId: 'student-en',
    question: 'What is a process and why does deadlock happen?',
    mode: 'key_points',
  });

  assert.equal(answer.kind, 'grounded');
  const documents = new Set(answer.citations.map((c) => c.documentName));
  assert.ok(documents.has('process-definition.txt'), `process passage not cited: ${[...documents]}`);
  assert.ok(documents.has('deadlock-notes.txt'), `deadlock passage not cited: ${[...documents]}`);
  assert.match(answer.answer, /memory/i);
  assert.match(answer.answer, /deadlock/i);
  assert.equal(answer.retrieval.multiPart.parts.length, 2);
});

test('multi-part Banglish: understands the question and cites both passages', async (t) => {
  const core = await createCore();
  t.after(() => core.close());
  for (const [name, text] of Object.entries(ENGLISH_DOCS)) {
    await seed(core, 'student-bl', name, text);
  }

  const answer = await core.teacher.answer({
    learnerId: 'student-bl',
    question: 'Process ki ar deadlock keno hoy?',
    mode: 'key_points',
  });

  assert.equal(answer.kind, 'grounded');
  const documents = new Set(answer.citations.map((c) => c.documentName));
  assert.ok(documents.has('process-definition.txt'), `process passage not cited: ${[...documents]}`);
  assert.ok(documents.has('deadlock-notes.txt'), `deadlock passage not cited: ${[...documents]}`);
  assert.equal(answer.retrieval.multiPart.parts.length, 2);
});

test('multi-part with an unsupported part: answers only the supported part and warns', async (t) => {
  const core = await createCore();
  t.after(() => core.close());
  for (const [name, text] of Object.entries(ENGLISH_DOCS)) {
    await seed(core, 'student-partial', name, text);
  }

  const answer = await core.teacher.answer({
    learnerId: 'student-partial',
    question: 'What is a process and what is the capital of Mongolia?',
    mode: 'key_points',
  });

  assert.equal(answer.kind, 'grounded');
  assert.ok(
    answer.warnings.some((w) => w.code === 'partial_material_coverage'),
    `expected a partial coverage warning, got: ${answer.warnings.map((w) => w.code).join(', ')}`,
  );
  const documents = new Set(answer.citations.map((c) => c.documentName));
  assert.ok(documents.has('process-definition.txt'));
  assert.equal(documents.has('deadlock-notes.txt'), false);
  assert.doesNotMatch(answer.answer, /Mongolia/i);
});

test('idle path: an unrelated multi-part question is still refused', async (t) => {
  const core = await createCore();
  t.after(() => core.close());
  for (const [name, text] of Object.entries(ENGLISH_DOCS)) {
    await seed(core, 'student-unsupported', name, text);
  }

  const answer = await core.teacher.answer({
    learnerId: 'student-unsupported',
    question: 'Who won the 2022 world cup final and what is the boiling point of mercury?',
    mode: 'key_points',
  });

  assert.equal(answer.kind, 'insufficient_material');
  assert.equal(answer.citations.length, 0);
});
