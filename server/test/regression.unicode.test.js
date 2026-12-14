/**
 * Regression tests for the two defects behind the mojibake screenshot:
 *
 *  1. A Bangla file name was stored as the multipart parser's latin1 reading of
 *     its UTF-8 bytes ("à¦¬à¦¾à¦‚à¦²à¦¾-à¦¨à§‹à¦Ÿ.pdf"), so the library, the
 *     passages, the citations and the search UI showed garbage.
 *  2. Old quizzes and attempts recorded that file name as the concept, so the
 *     Adaptive Coach offered to practise "বাংলা-নোট.pdf".
 *
 * Both are checked through the real HTTP API against the real store, plus the
 * helper functions, so the fix cannot regress silently.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHarness } from './helpers/harness.js';
import { decodeUploadFilename, cleanDisplayName, repairDisplayName } from '../src/documents/filename.js';
import { GENERAL_TOPIC, isFileNameLabel, topicLabelFor } from '../src/quiz/topics.js';

const BANGLA_PDF = await fs.readFile(new URL('./fixtures/bangla-text-layer.pdf', import.meta.url));
const BANGLA_NAME = 'বাংলা-উদ্ভিদবিজ্ঞান.txt';
const MOJIBAKE_NAME = Buffer.from(BANGLA_NAME, 'utf8').toString('latin1');

const BANGLA_NOTES = `সালোকসংশ্লেষণ হলো সবুজ উদ্ভিদের আলোক শক্তিকে রাসায়নিক শক্তিতে রূপান্তরের প্রক্রিয়া।

ক্লোরোফিল হলো পাতায় থাকা সবুজ রঞ্জক যা সূর্যের আলোক শক্তি শোষণ করে।

মাইটোকন্ড্রিয়া হলো কোষের সেই অঙ্গাণু যেখানে শ্বসন প্রক্রিয়ায় শক্তি উৎপন্ন হয়।

শ্বসন হলো সেই প্রক্রিয়া যেখানে গ্লুকোজ ভেঙে কোষের জন্য শক্তি তৈরি হয়।

প্রস্বেদন হলো উদ্ভিদের পাতা থেকে জলীয় বাষ্প বেরিয়ে যাওয়ার প্রক্রিয়া।`;

test('filename: a latin1 reading of UTF-8 bytes is decoded exactly once', () => {
  assert.equal(decodeUploadFilename(MOJIBAKE_NAME), BANGLA_NAME);
  // Decoding again must not corrupt the repaired name.
  assert.equal(decodeUploadFilename(decodeUploadFilename(MOJIBAKE_NAME)), BANGLA_NAME);
  assert.equal(cleanDisplayName(MOJIBAKE_NAME), BANGLA_NAME);
  // A name that is already correct is left alone, in any script.
  assert.equal(decodeUploadFilename(BANGLA_NAME), BANGLA_NAME);
  assert.equal(decodeUploadFilename('notes.pdf'), 'notes.pdf');
  // A real latin1 name is not valid UTF-8, so it survives untouched.
  assert.equal(decodeUploadFilename('café.pdf'), 'café.pdf');
  assert.equal(decodeUploadFilename('résumé-notes.md'), 'résumé-notes.md');
});

test('filename: cleaning keeps the extension and removes path and bidi tricks', () => {
  assert.equal(cleanDisplayName('../../etc/passwd.txt'), 'passwd.txt');
  assert.equal(cleanDisplayName('নোট\u202E.txt'), 'নোট.txt');
  assert.equal(cleanDisplayName(''), 'document');
  assert.equal(repairDisplayName(MOJIBAKE_NAME), BANGLA_NAME);
  assert.equal(repairDisplayName('notes.pdf'), 'notes.pdf');
  assert.equal(repairDisplayName(''), '');
});

test('concept labels: a file name is never a concept', () => {
  assert.equal(topicLabelFor(null), GENERAL_TOPIC);
  assert.equal(topicLabelFor(''), GENERAL_TOPIC);
  assert.equal(topicLabelFor('# Database transactions'), 'Database transactions');
  assert.equal(topicLabelFor(BANGLA_NAME), GENERAL_TOPIC);
  // Extraction noise is not a concept the learner can act on.
  assert.equal(topicLabelFor('= ১ িল টা র]'), GENERAL_TOPIC);
  assert.equal(topicLabelFor('২'), GENERAL_TOPIC);
  assert.equal(topicLabelFor('***'), GENERAL_TOPIC);
  assert.equal(topicLabelFor('(a)'), GENERAL_TOPIC);
  // Real headings, including Bangla ones, still come through.
  assert.equal(topicLabelFor('Data Definition Language (DDL)'), 'Data Definition Language (DDL)');
  assert.equal(topicLabelFor('DBMS 1-Tier Architecture'), 'DBMS 1-Tier Architecture');
  assert.equal(topicLabelFor('## সালোকসংশ্লেষণ'), 'সালোকসংশ্লেষণ');
  assert.equal(topicLabelFor('• Transactions'), 'Transactions');
  assert.equal(topicLabelFor(MOJIBAKE_NAME), GENERAL_TOPIC);
  assert.equal(isFileNameLabel('chapter-3.pdf'), true);
  assert.equal(isFileNameLabel('Photosynthesis'), false);
});

test('upload: a Bangla file name survives storage, listing, passages and search', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const created = await h.api.upload(BANGLA_NAME, Buffer.from(BANGLA_NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.material.name, BANGLA_NAME);
  assert.equal(created.body.material.status, 'ready');

  const list = await h.api.get('/api/materials');
  assert.equal(list.body.materials[0].name, BANGLA_NAME);

  const detail = await h.api.get(`/api/materials/${created.body.material.id}/passages`);
  assert.ok(detail.body.passages.length > 0);
  for (const passage of detail.body.passages) assert.ok(passage.text.length > 0);

  const passages = await h.store.readPassages(created.body.material.id);
  assert.ok(passages.length > 0);
  for (const passage of passages) assert.equal(passage.documentName, BANGLA_NAME);

  const search = await h.api.get(`/api/materials/search?q=${encodeURIComponent('সালোকসংশ্লেষণ')}`);
  assert.equal(search.status, 200, JSON.stringify(search.body));
  assert.ok(search.body.results.length > 0, 'the Bangla query must find the Bangla passage');
  for (const result of search.body.results) assert.equal(result.documentName, BANGLA_NAME);
});

test('upload: an already-decoded Bangla name is not decoded a second time', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  // What a client sends when the parser hands the name through unchanged.
  const created = await h.api.upload(BANGLA_NAME, Buffer.from(BANGLA_NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.material.name, BANGLA_NAME);
  assert.ok(!created.body.material.name.includes('à¦'), 'the name must not be mojibake');
  assert.ok(!created.body.material.name.includes('Ã'), 'the name must not be double-encoded');
});

test('old records: a name stored as mojibake is repaired when it is read', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const created = await h.api.upload('plant-notes.txt', Buffer.from(BANGLA_NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(created.status, 201);
  const materialId = created.body.material.id;

  // Simulate data written before the fix: the material and its passages hold the
  // mangled name, exactly as the screenshot showed.
  await h.store.rewriteCollectionForRepair('materials', (record) => {
    if (record.id !== materialId) return false;
    record.name = MOJIBAKE_NAME;
    return true;
  });
  const passages = await h.store.readPassages(materialId);
  await h.store.savePassages(
    materialId,
    passages.map((passage) => ({ ...passage, documentName: MOJIBAKE_NAME })),
  );

  const list = await h.api.get('/api/materials');
  assert.equal(list.body.materials[0].name, BANGLA_NAME);
  const repairedPassages = await h.store.readPassages(materialId);
  assert.equal(repairedPassages[0].documentName, BANGLA_NAME);
  // Nothing was deleted: the passages and the record are still there.
  assert.equal(repairedPassages.length, passages.length);
  assert.equal(list.body.materials.length, 1);
});

test('quiz and coach: the concept comes from the material, not from the file name', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const created = await h.api.upload(BANGLA_NAME, Buffer.from(BANGLA_NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));

  const generated = await h.api.post('/api/quiz/generate', { questionCount: 4 });
  assert.equal(generated.status, 201, JSON.stringify(generated.body));
  const quiz = generated.body.quiz;

  const stored = await h.store.getQuiz(quiz.id, 'test-learner');
  assert.ok(stored.questions.length > 0);
  for (const question of stored.questions) {
    assert.equal(question.topic, GENERAL_TOPIC);
    assert.equal(isFileNameLabel(question.topic), false);
    // The document is still named correctly in the question's source.
    assert.equal(question.source.documentName, BANGLA_NAME);
  }

  // Answer badly so the coach has a real practice signal to act on.
  const answers = stored.questions.map((question) => (question.answerIndex + 1) % question.options.length);
  const submitted = await h.api.post(`/api/quiz/${quiz.id}/submit`, { answers });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));

  const plan = (await h.api.get('/api/coach/plan')).body;
  assert.equal(plan.mode, 'adaptive');
  assert.equal(plan.recommendation.topic, GENERAL_TOPIC);
  assert.equal(plan.recommendation.topicLabel, GENERAL_TOPIC);
  assert.equal(isFileNameLabel(plan.recommendation.topic), false);
  // The concept, its label, the reason and the link never name the file. The
  // document name may still appear in the evidence, where it is the source.
  assert.doesNotMatch(plan.recommendation.reason, /বাংলা-উদ্ভিদবিজ্ঞান\.txt/);
  assert.doesNotMatch(plan.recommendation.href, /বাংলা|à¦/);
  assert.doesNotMatch(JSON.stringify(plan.recommendation.topic), /à¦/);
});

test('teacher: the general-knowledge scope never cites the material', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const created = await h.api.upload(BANGLA_NAME, Buffer.from(BANGLA_NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(created.status, 201);

  // No provider key in the suite, so a general answer is honestly unavailable -
  // and it must not quietly become a cited answer from the material instead.
  const general = await h.api.post('/api/chat', { question: 'সালোকসংশ্লেষণ কী?', scope: 'general' });
  assert.equal(general.status, 200, JSON.stringify(general.body));
  assert.deepEqual(general.body.citations, []);
  assert.ok(
    general.body.warnings.some((warning) => warning.code === 'general_scope_unavailable'),
    `expected a general-scope warning, got ${JSON.stringify(general.body.warnings)}`,
  );

  // The same question in the default scope is answered from the document.
  const grounded = await h.api.post('/api/chat', { question: 'সালোকসংশ্লেষণ কী?', scope: 'material' });
  assert.equal(grounded.status, 200, JSON.stringify(grounded.body));
  assert.equal(grounded.body.kind, 'grounded');
  assert.ok(grounded.body.citations.length > 0);
  assert.equal(grounded.body.citations[0].documentName, BANGLA_NAME);

  // An unknown scope is rejected instead of being treated as the default.
  const invalid = await h.api.post('/api/chat', { question: 'সালোকসংশ্লেষণ কী?', scope: 'any' });
  assert.equal(invalid.status, 400);
});

const DATABASE_NOTES = `A database transaction is a unit of work that either completes entirely or is rolled back.

Atomicity means every statement in a transaction succeeds, or none of them takes effect.

Isolation keeps one transaction from reading another transaction's uncommitted rows.

A write-ahead log records changes before they reach the data file, so recovery can replay them.`;

test('Bangla text-layer PDF: extract, chunk, retrieve and answer stay in Bangla', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const created = await h.api.upload('উদ্ভিদবিজ্ঞান-সালোকসংশ্লেষণ.pdf', BANGLA_PDF, {
    mimeType: 'application/pdf',
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const material = created.body.material;
  assert.equal(material.status, 'ready');
  assert.equal(material.language, 'bn');
  assert.ok(material.charCount > 100, `expected extracted text, got ${material.charCount} characters`);

  // The text layer is read in logical order, not one glyph per space, and no
  // character is replaced by a fallback box.
  const passages = await h.store.readPassages(material.id);
  assert.ok(passages.length > 0);
  const text = passages.map((passage) => passage.text).join('\n');
  assert.match(text, /সালোকসংশ্লেষণ হলো সবুজ উদ্ভিদের/);
  assert.match(text, /ক্লোরোফিল/);
  assert.match(text, /ক্যালভিন চক্র/);
  assert.match(text, /মাইটোকন্ড্রিয়া/);
  assert.ok(!text.includes('\uFFFD'), 'the extracted text must not contain replacement characters');
  // The first line becomes the passage heading, so a citation names a topic.
  assert.match(passages[0].heading ?? '', /সালোকসংশ্লেষণ/);

  for (const query of ['সালোকসংশ্লেষণ কী', 'ক্লোরোফিল কী', 'ক্যালভিন চক্র']) {
    const search = await h.api.get(`/api/materials/search?q=${encodeURIComponent(query)}`);
    assert.equal(search.status, 200, JSON.stringify(search.body));
    assert.ok(search.body.resultCount > 0, `expected a Bangla result for ${query}`);
    for (const result of search.body.results) {
      assert.equal(result.documentName, 'উদ্ভিদবিজ্ঞান-সালোকসংশ্লেষণ.pdf');
      assert.equal(result.pageNumber, 1);
    }
  }

  const answer = await h.api.post('/api/chat', {
    question: 'সালোকসংশ্লেষণ কী?',
    scope: 'selected',
    materialIds: [material.id],
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.kind, 'grounded');
  assert.ok(answer.body.citations.length > 0);
  assert.equal(answer.body.citations[0].documentName, 'উদ্ভিদবিজ্ঞান-সালোকসংশ্লেষণ.pdf');
  assert.equal(answer.body.citations[0].pageNumber, 1);
  // A Bangla answer, not an English refusal or a transliteration.
  assert.match(answer.body.answer, /[\u0980-\u09FF]/);
});

test('teacher: a selected document scope never falls back to another PDF', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const plants = await h.api.upload('plants.txt', Buffer.from(BANGLA_NOTES, 'utf8'), { mimeType: 'text/plain' });
  const databases = await h.api.upload('databases.txt', Buffer.from(DATABASE_NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(plants.status, 201);
  assert.equal(databases.status, 201);

  // Ask about databases, but select only the plants document. The answer must
  // not cite the database PDF, even though it is the only one that covers it.
  const scoped = await h.api.post('/api/chat', {
    question: 'What is atomicity in a database transaction?',
    scope: 'selected',
    materialIds: [plants.body.material.id],
  });
  assert.equal(scoped.status, 200, JSON.stringify(scoped.body));
  assert.deepEqual(scoped.body.citations, []);
  assert.equal(scoped.body.scope, 'selected');
  assert.deepEqual(scoped.body.retrieval.searchedMaterialIds, [plants.body.material.id]);
  assert.notEqual(scoped.body.kind, 'grounded');

  // The same question with the whole library selected is answered and cited.
  const all = await h.api.post('/api/chat', {
    question: 'What is atomicity in a database transaction?',
    scope: 'all',
  });
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.equal(all.body.kind, 'grounded');
  assert.ok(all.body.citations.length > 0);
  for (const citation of all.body.citations) {
    assert.equal(citation.documentName, 'databases.txt');
  }
});

test('teacher: a follow-up keeps the scope of the turn before it', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const plants = await h.api.upload('plants.txt', Buffer.from(BANGLA_NOTES, 'utf8'), { mimeType: 'text/plain' });
  const databases = await h.api.upload('databases.txt', Buffer.from(DATABASE_NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(plants.status, 201);
  assert.equal(databases.status, 201);

  const first = await h.api.post('/api/chat', {
    question: 'সালোকসংশ্লেষণ কী?',
    scope: 'selected',
    materialIds: [plants.body.material.id],
  });
  assert.equal(first.body.kind, 'grounded');
  assert.equal(first.body.scope, 'selected');

  // The client sends only the follow-up question and the session id. The server
  // must inherit both the document ids and the scope, not search the library.
  const followUp = await h.api.post('/api/chat', {
    question: 'আরো বলো',
    sessionId: first.body.sessionId,
  });
  assert.equal(followUp.status, 200, JSON.stringify(followUp.body));
  assert.equal(followUp.body.scope, 'selected');
  assert.deepEqual(followUp.body.materialIds, [plants.body.material.id]);
  assert.deepEqual(followUp.body.retrieval.searchedMaterialIds, [plants.body.material.id]);

  // The stored transcript records the source too, so reopening it is honest.
  const stored = await h.api.get(`/api/chat/sessions/${first.body.sessionId}`);
  const answers = stored.body.session.messages.filter((message) => message.role === 'assistant');
  assert.equal(answers.length, 2);
  for (const answer of answers) {
    assert.equal(answer.scope, 'selected');
    assert.deepEqual(answer.materialIds, [plants.body.material.id]);
  }
});

test('old practice history: a stored file-name topic is replaced, not shown', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const created = await h.api.upload(BANGLA_NAME, Buffer.from(BANGLA_NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  const generated = await h.api.post('/api/quiz/generate', { questionCount: 4 });
  const quiz = generated.body.quiz;
  const stored = await h.store.getQuiz(quiz.id, 'test-learner');
  const answers = stored.questions.map((question) => (question.answerIndex + 1) % question.options.length);
  await h.api.post(`/api/quiz/${quiz.id}/submit`, { answers });

  // Rewrite history the way it looked before the fix: the file name as topic.
  await h.store.rewriteCollectionForRepair('quizzes', (record) => {
    if (record.id !== quiz.id) return false;
    for (const question of record.questions) question.topic = BANGLA_NAME;
    return true;
  });
  await h.store.rewriteCollectionForRepair('attempts', (record) => {
    if (record.quizId !== quiz.id) return false;
    for (const result of record.results ?? []) result.topic = MOJIBAKE_NAME;
    return true;
  });

  const profile = (await h.api.get('/api/dna')).body;
  assert.ok(profile.concepts.length > 0);
  for (const concept of profile.concepts) {
    assert.equal(concept.concept, GENERAL_TOPIC);
    assert.equal(isFileNameLabel(concept.concept), false);
  }
  // The document itself is still named in the evidence, and still repaired.
  assert.equal(profile.concepts[0].documents[0].documentName, BANGLA_NAME);
  assert.equal(profile.concepts[0].quiz.answered, 4);

  const plan = (await h.api.get('/api/coach/plan')).body;
  assert.equal(plan.recommendation.topic, GENERAL_TOPIC);
  assert.doesNotMatch(JSON.stringify(plan), /à¦/);
  assert.equal(created.status, 201);
});
