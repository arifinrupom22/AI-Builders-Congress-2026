/**
 * Answer-quality regressions for the AI Teacher pipeline.
 *
 * The reported failure: asking about a "choke input filter" retrieved and
 * quoted the Capacitor Filter passage, because "filter", "input", "output"
 * and "dc" matched while the absent word "choke" was ignored by the gate.
 *
 * These tests cover the general fix, not one hardcoded answer:
 *   - retrieval rejects a passage about a different circuit concept,
 *   - the extractive fallback never quotes unrelated text,
 *   - document-grounded answers cite real passages and stay in the right language,
 *   - general-knowledge fallback is labelled and never shows document citations,
 *   - citation checks catch a negated claim against a positive passage,
 *   - prompts ask for full coverage and factual checking.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createHarness, createCore } from './helpers/harness.js';
import { createTeacher } from '../src/ai/teacher.js';
import { buildDemoAnswer } from '../src/ai/demoTeacher.js';
import { verifyClaimSupport, findUnsupportedClaims, hasNegation } from '../src/ai/grounding.js';
import { buildAnswerMessages, buildGeneralMessages, UNSUPPORTED_CLAIM_RETRY_DIRECTIVE, UNCITED_CLAIM_RETRY_DIRECTIVE, buildMultiPartCoverageDirective } from '../src/ai/prompts.js';

const MECHATRONICS = `Mechatronics is an interdisciplinary branch of engineering that combines mechanical engineering, electronics, control engineering and computer science.

The main components of a mechatronics system are sensors, actuators, controllers, microcontrollers and mechanical structures.

Mechatronics is applied in robotics, automotive systems, medical devices and automated manufacturing.

A sensor measures a physical quantity such as temperature or pressure and converts it into an electrical signal. Examples of sensors are a thermocouple and a photodiode.

An actuator converts an electrical signal into physical motion. Examples of actuators are an electric motor and a hydraulic cylinder.`;

const ELECTRONICS_CAPACITOR = `Capacitor Filter
A capacitor filter is connected in parallel with the load. The capacitor charges while the rectified output rises, and it discharges through the load when the input falls. This charging and discharging reduces the ripple and produces a smoother DC output.`;

const ELECTRONICS_CHOKE = `Choke Input Filter
A choke input filter places an inductor (choke) in series with the rectifier output and the load. The choke opposes changes in current, so it smooths the pulsating DC output. A capacitor may follow the choke for extra smoothing.`;

const ELECTRONICS_MFILTER = `M-Filter
An M-filter, also called a pi filter, is built from two capacitors and one choke. In the M-filter construction, the choke is connected in series with the rectifier output and one capacitor is connected in parallel on each side of the choke. The first capacitor bypasses AC ripple, the series choke opposes changes in current, and the second capacitor reduces ripple further to produce a smoother DC output.`;

const NEPHRON_BANGLA = `নেফ্রন হলো বৃক্কের কার্যকরী একক, যা রক্ত পরিশোধন করে মূত্র তৈরি করে।

নেফ্রনের গঠনে প্রধান অংশগুলি হলো গ্লোমেরুলাস, বোম্যানের ক্যাপসুল, প্রক্সিমাল নলিকা, হেনলির লুপ, ডিস্টাল নলিকা এবং সংগ্রাহক নলিকা।

গ্লোমেরুলাসে রক্ত পরিশোধিত হয়ে গ্লোমেরুলার ফিল্ট্রেট তৈরি হয়, যা পরে নলিকায় পুনঃশোষণ ও নিঃসরণের মাধ্যমে মূত্রে পরিণত হয়।

মূত্র তৈরি হওয়ার পর তা সংগ্রাহক নলিকা দিয়ে রেনাল পেলভিসে যায়, তারপর ইউরেটার দিয়ে মূত্রথলিতে পৌঁছায়। রেনাল পেলভিস নেফ্রনের অংশ নয়।`;

async function upload(h, name, text) {
  const res = await h.api.upload(name, Buffer.from(text, 'utf8'), { mimeType: 'text/plain' });
  assert.equal(res.status, 201, `${name}: ${JSON.stringify(res.body)}`);
  return res.body.material;
}

function stubProvider(reply) {
  const calls = [];
  return {
    calls,
    provider: {
      id: 'stub',
      label: 'Stub',
      model: 'stub-1',
      async chat({ messages }) {
        calls.push(messages);
        return { content: reply, providerId: 'stub' };
      },
    },
  };
}

function liveTeacher(h, provider) {
  return createTeacher({
    retrieval: h.retrieval,
    provider,
    config: h.config,
    logger: { info() {}, warn() {}, debug() {} },
  });
}

test('Test A - Mechatronics: definition, components and applications are all answered with citations', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'mechatronics-notes.txt', MECHATRONICS);

  const res = await h.api.post('/api/chat', {
    question: 'What is Mechatronics? Explain its main components and applications.',
    length: 'detailed',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  assert.ok(res.body.citations.every((c) => c.documentName === 'mechatronics-notes.txt'));
  assert.match(res.body.answer, /mechanical engineering/i);
  assert.match(res.body.answer, /electronics/i);
  assert.match(res.body.answer, /control engineering/i);
  assert.match(res.body.answer, /sensor/i);
  assert.match(res.body.answer, /actuator/i);
  assert.match(res.body.answer, /robotics|manufacturing/i);
});

test('Test B - Sensor vs actuator: both categories and two examples each are present', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'mechatronics-notes.txt', MECHATRONICS);

  const res = await h.api.post('/api/chat', {
    question: 'What is the difference between a sensor and an actuator? Give two examples of each.',
    length: 'detailed',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  // Sensor definition and its two examples.
  assert.match(res.body.answer, /sensor measures|measures a physical quantity/i);
  assert.match(res.body.answer, /thermocouple/i);
  assert.match(res.body.answer, /photodiode/i);
  // Actuator definition and its two examples.
  assert.match(res.body.answer, /actuator converts|converts an electrical signal into physical motion/i);
  assert.match(res.body.answer, /electric motor/i);
  assert.match(res.body.answer, /hydraulic cylinder/i);
});

test('Test C - Nephron in Bangla: structure, urine formation and correct anatomy', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'biology-nephron-bn.txt', NEPHRON_BANGLA);

  const res = await h.api.post('/api/chat', {
    question: 'নেফ্রন কী? নেফ্রনের গঠন বর্ণনা করো এবং কীভাবে এটি মূত্র তৈরিতে সাহায্য করে তা ব্যাখ্যা করো।',
    length: 'detailed',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  assert.equal(res.body.citations[0].documentName, 'biology-nephron-bn.txt');
  assert.ok((res.body.answer.match(/[\u0980-\u09FF]/g) ?? []).length > 40, 'answer must be Bangla script');
  assert.match(res.body.answer, /বৃক্কের কার্যকরী একক/);
  assert.match(res.body.answer, /গ্লোমেরুলাস/);
  assert.match(res.body.answer, /হেনলির লুপ/);
  assert.match(res.body.answer, /মূত্র/);
  assert.match(res.body.answer, /রেনাল পেলভিস নেফ্রনের অংশ নয়/);
});

test('Test D - Capacitor filter: parallel connection, charge/discharge explanation, no invented numbers', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'capacitor-filter.txt', ELECTRONICS_CAPACITOR);

  const res = await h.api.post('/api/chat', {
    question: 'What is a capacitor filter? Explain how it reduces ripple in the output of a rectifier.',
    length: 'detailed',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  assert.match(res.body.answer, /parallel/i);
  assert.match(res.body.answer, /charg/i);
  assert.match(res.body.answer, /discharg/i);
  assert.match(res.body.answer, /ripple/i);
  // No unsupported numerical demonstration (for example "10 µF", "50 V", "2.5 V").
  const withoutCitations = res.body.answer.replace(/\[S\d+\]/g, '');
  assert.doesNotMatch(withoutCitations, /\b\d+(?:\.\d+)?\s*(?:µf|uf|mf|farad|f\b|v\b|volt|a\b|amp|hz|ohm|ω)/i);
});

test('Test E - Choke input filter with only capacitor material: irrelevant passage is rejected', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'capacitor-filter.txt', ELECTRONICS_CAPACITOR);

  const query =
    'What is a choke input filter? Explain its working principle and how it helps produce a smoother DC output.';
  const search = await h.retrieval.search({ learnerId: 'test-learner', query });
  assert.equal(search.supported, false, 'chip capacitor material must not support a choke question');
  assert.equal(search.results.length, 0);
  assert.equal(search.reason, 'missing_key_concept');
  assert.ok(search.blockingTerms.includes('choke'));
  assert.equal(search.candidates.length, 0, 'the unrelated passage must not even be offered as a close candidate');

  const res = await h.api.post('/api/chat', { question: query, length: 'detailed', scope: 'material' });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'insufficient_material');
  assert.deepEqual(res.body.citations, []);
  assert.match(res.body.answer, /does not contain sufficient information/i);
  assert.match(res.body.answer, /upload a relevant page|general explanation/i);
  assert.doesNotMatch(res.body.answer, /connected in parallel with the load/i);
  assert.doesNotMatch(res.body.answer, /charges while the rectified output rises/i);
});

test('Test E2 - Choke input filter when both passages exist: choke is the top source, not the capacitor', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'capacitor-filter.txt', ELECTRONICS_CAPACITOR);
  await upload(h, 'choke-filter.txt', ELECTRONICS_CHOKE);

  const res = await h.api.post('/api/chat', {
    question: 'What is a choke input filter? Explain its working principle and how it helps produce a smoother DC output.',
    length: 'detailed',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  assert.equal(res.body.citations[0].documentName, 'choke-filter.txt');
  assert.match(res.body.answer, /inductor|choke/i);
  assert.match(res.body.answer, /series/i);
  assert.match(res.body.answer, /opposes changes in current/i);
});

test('Test F - M-filter: pi-filter construction and working are found, not a plain capacitor answer', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'capacitor-filter.txt', ELECTRONICS_CAPACITOR);
  await upload(h, 'choke-filter.txt', ELECTRONICS_CHOKE);
  await upload(h, 'm-filter.txt', ELECTRONICS_MFILTER);

  const query =
    "Explain the construction and working principle of an M-filter. How does it reduce ripple in a rectifier's output?";
  const search = await h.retrieval.search({ learnerId: 'test-learner', query });
  assert.equal(search.results[0].documentName, 'm-filter.txt');

  const res = await h.api.post('/api/chat', { question: query, length: 'detailed', scope: 'material' });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  assert.equal(res.body.citations[0].documentName, 'm-filter.txt');
  assert.match(res.body.answer, /pi filter|two capacitors/i);
  assert.match(res.body.answer, /choke/i);
  assert.match(res.body.answer, /series/i);
  // The plain capacitor passage is not the evidence for this answer.
  assert.ok(res.body.citations.some((c) => c.documentName === 'm-filter.txt'));
  assert.equal(res.body.citations[0].documentName === 'capacitor-filter.txt', false);
});

test('Test G - Unsupported question: refused in material mode, labelled general explanation only with a provider', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'mechatronics-notes.txt', MECHATRONICS);

  const question = 'Explain the Krebs cycle and oxidative phosphorylation.';
  const material = await h.api.post('/api/chat', { question, scope: 'material' });
  assert.equal(material.body.kind, 'insufficient_material');
  assert.deepEqual(material.body.citations, []);

  const reply = 'The Krebs cycle is a series of reactions in the mitochondrial matrix that releases stored energy.';
  const { provider, calls } = stubProvider(reply);
  const teacher = liveTeacher(h, provider);

  // Explicit general knowledge: labelled, zero document citations.
  const general = await teacher.answer({ learnerId: 'test-learner', question, scope: 'general' });
  assert.equal(general.kind, 'general');
  assert.equal(general.answerBasis, 'general_knowledge');
  assert.deepEqual(general.citations, []);
  assert.ok(general.warnings.some((w) => w.code === 'explicit_general_scope'));
  assert.equal(general.answer.includes('[S'), false);

  // Material + AI: general fallback with a warning and no document citations.
  const fallback = await teacher.answer({ learnerId: 'test-learner', question, scope: 'material_ai' });
  assert.equal(fallback.kind, 'general');
  assert.equal(fallback.answerBasis, 'general_knowledge');
  assert.deepEqual(fallback.citations, []);
  assert.ok(fallback.warnings.some((w) => w.code === 'general_explanation'));
  assert.equal(fallback.answer.includes('[S'), false);
  assert.ok(calls.length >= 2);

  // Strict material scope never reaches the general model, even with a provider.
  const before = calls.length;
  const strict = await teacher.answer({ learnerId: 'test-learner', question, scope: 'material' });
  assert.equal(strict.kind, 'insufficient_material');
  assert.deepEqual(strict.citations, []);
  assert.equal(calls.length, before, 'strict material mode must not call the general model');

  // No provider: the refusal explains that no general answer can be generated.
  const offline = liveTeacher(h, null);
  const noProvider = await offline.answer({ learnerId: 'test-learner', question, scope: 'material_ai' });
  assert.equal(noProvider.kind, 'insufficient_material');
  assert.deepEqual(noProvider.citations, []);
  assert.ok(noProvider.warnings.some((w) => w.code === 'no_provider'));
  assert.match(noProvider.provenance, /No AI provider is configured/i);
});

test('Test H - Wrong retrieval with embeddings enabled: vector similarity cannot bring the capacitor passage back', async (t) => {
  // A deliberately naive embedder: every text maps to the same vector, so every
  // passage looks semantically identical. Only the relevance gate can stop it.
  const embedder = {
    enabled: true,
    model: 'uniform-fake',
    dimensions: 2,
    async embedDocuments(texts) {
      return texts.map(() => [1, 0]);
    },
    async embedQuery() {
      return [1, 0];
    },
  };
  const core = await createCore({ embedder });
  t.after(() => core.close());

  const { ingestMaterial } = await import('../src/documents/ingest.js');
  const seeded = await ingestMaterial({
    store: core.store,
    retrieval: core.retrieval,
    config: core.config,
    logger: core.logger,
    learnerId: 'student-h',
    buffer: Buffer.from(ELECTRONICS_CAPACITOR, 'utf8'),
    filename: 'capacitor-filter.txt',
    mimeType: 'text/plain',
    embedder,
  });
  assert.equal(seeded.ok, true);

  const search = await core.retrieval.search({
    learnerId: 'student-h',
    query: 'What is a choke input filter? Explain its working principle and how it helps produce a smoother DC output.',
  });
  assert.equal(search.semantic.used, true, 'the vector path ran and was compared');
  assert.equal(search.supported, false);
  assert.equal(search.results.length, 0, 'a semantic-only hit must not answer a missing concept');
  assert.equal(search.answer === undefined, true);
  assert.equal(JSON.stringify(search.results).includes('Capacitor'), false);
});

test('Local extractive fallback refuses when no sentence overlaps the question', () => {
  const capacitor = {
    id: 'S1',
    documentName: 'capacitor-filter.txt',
    pageNumber: 1,
    text: ELECTRONICS_CAPACITOR,
    score: 0.9,
    matchedTerms: [],
  };
  const demo = buildDemoAnswer({
    question: 'Describe the structure of the human nephron.',
    passages: [capacitor],
    mode: 'simple',
    length: 'detailed',
    language: 'en',
  });
  assert.equal(demo.noRelevantPassage, true);
  assert.equal(demo.picked.length, 0);
  assert.deepEqual(demo.markdown, buildDemoAnswer({ question: 'Describe the structure of the human nephron.', passages: [], mode: 'simple', length: 'detailed', language: 'en' }).markdown);
  assert.match(demo.markdown, /does not contain sufficient information/i);
  assert.doesNotMatch(demo.markdown, /connected in parallel/i);
});

test('Local extractive fallback does not treat a shared request word like "example" as topic evidence', () => {
  const algorithm = {
    id: 'S1',
    documentName: 'Algorithm Lecture 1.pdf',
    pageNumber: 33,
    text: 'For example, we might get best behavior from a sorting algorithm if the input to it is already sorted.',
    score: 0.5,
  };
  const question = 'What is a reflex action? Explain the reflex arc with a suitable example.';
  const demo = buildDemoAnswer({
    question,
    passages: [algorithm],
    mode: 'simple',
    length: 'detailed',
    language: 'en',
  });
  assert.equal(demo.noRelevantPassage, true);
  assert.deepEqual(demo.picked, []);
  assert.match(demo.markdown, /does not contain sufficient information/i);
  assert.doesNotMatch(demo.markdown, /sorting algorithm|best behavior|already sorted/i);
  assert.doesNotMatch(demo.markdown, /Nothing beyond your material is needed/i);
  assert.match(demo.markdown, /no document text was used as an answer/i);
});

test('Test G2 - Reflex question with algorithm-only notes is refused offline without unrelated source text', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'Algorithm Lecture 1.txt',
    'Complexity. Complexity time for an algorithm to run t(n) is a function of input. For example, we might get best behavior from a sorting algorithm if the input to it is already sorted.',
  );
  const question = 'What is a reflex action? Explain the reflex arc with a suitable example.';
  const search = await h.retrieval.search({ learnerId: 'test-learner', query: question });
  assert.equal(search.supported, false);
  assert.equal(search.results.length, 0);

  const response = await h.api.post('/api/chat', { question, scope: 'material_ai' });
  assert.equal(response.status, 200);
  assert.equal(response.body.kind, 'insufficient_material');
  assert.deepEqual(response.body.citations, []);
  assert.doesNotMatch(response.body.answer, /sorting algorithm|best behavior|already sorted/i);
  assert.doesNotMatch(response.body.answer, /Local extractive answer: selected and quoted/i);
  assert.ok(response.body.warnings.some((warning) => warning.code === 'no_provider'));
});

test('Local extractive fallback never adds unrelated sentences from another retrieved passage', () => {
  const passages = [
    {
      id: 'S1',
      documentName: 'database.txt',
      pageNumber: 1,
      text: 'A transaction is an all-or-nothing unit of work. A foreign key references a primary key.',
      score: 0.9,
      matchedTerms: ['transaction', 'foreign', 'key'],
    },
    {
      id: 'S2',
      documentName: 'thermodynamics.txt',
      pageNumber: 1,
      text: 'Thermodynamics studies heat, work, temperature and energy transfer.',
      score: 0.4,
      matchedTerms: ['work'],
    },
  ];
  const demo = buildDemoAnswer({
    question: 'What is a transaction and what is a foreign key?',
    passages,
    mode: 'key_points',
    length: 'detailed',
    language: 'en',
  });
  assert.ok(demo.picked.length > 0);
  assert.ok(demo.picked.every((sentence) => sentence.passage.id === 'S1'));
  assert.match(demo.markdown, /transaction/i);
  assert.match(demo.markdown, /foreign key/i);
  assert.doesNotMatch(demo.markdown, /thermodynamics|temperature/i);
});

test('Citation check rejects an explicit negation that the cited passage does not make', () => {
  const passage = {
    id: 'S1',
    text: 'An index speeds up reads but adds storage and write cost.',
  };
  const answer = 'An index never adds storage or write cost. [S1]';
  const support = verifyClaimSupport(answer, [passage]);
  assert.equal(support.claims[0].status, 'unsupported');
  assert.ok(support.claims[0].reasons.includes('negation_mismatch'));
  const problems = findUnsupportedClaims(answer, [passage]);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].reason, 'negation_mismatch');
});

test('Bangla negation check ignores ordinary words that contain the letters না', () => {
  // "জানা" (to know) and "মানা" (to obey) contain "না" but are not negations.
  assert.equal(hasNegation('এই তথ্যটি জানা দরকার।'), false);
  assert.equal(hasNegation('কথাটি মানা নয়।'), true, 'a real negative sentence is still detected');
  assert.equal(hasNegation('অস্থি লম্বা হয় না।'), true);
  assert.equal(hasNegation('এখানে কিছু নেই।'), true);
  assert.equal(hasNegation('This claim is not supported.'), true);
});

test('Unsupported-claim retry covers negation and wording, not only numbers', () => {
  assert.match(UNSUPPORTED_CLAIM_RETRY_DIRECTIVE, /negation/i);
  assert.match(UNSUPPORTED_CLAIM_RETRY_DIRECTIVE, /wording/i);
  assert.match(UNSUPPORTED_CLAIM_RETRY_DIRECTIVE, /number or unit/i);
});

test('Prompts require full question coverage and factual checking without forcing invented values', () => {
  const grounded = buildAnswerMessages({
    question: 'What is a choke input filter? Explain its working principle.',
    passages: [{ id: 'S1', documentName: 'a.pdf', pageNumber: 1, text: ELECTRONICS_CHOKE }],
    mode: 'simple',
    length: 'standard',
    language: 'en',
  });
  assert.match(grounded[0].content, /CHECK THE QUESTION BEFORE YOU WRITE/);
  assert.match(grounded[0].content, /requested count/i);
  assert.match(grounded[0].content, /Never invent numbers, dates, units, examples or worked calculations/i);
  assert.match(grounded[0].content, /A capacitor filter is not a choke input filter/i);
  assert.match(grounded[0].content, /FALSE PREMISES AND USER PRESSURE/);
  assert.match(grounded[0].content, /KEEP THE SOURCE'S KEY TERMS/);
  assert.match(grounded[0].content, /committed in full or rolled back/i);
  assert.match(grounded[0].content, /keep that English term in the answer/i);
  assert.match(grounded[0].content, /do not replace it only with a transliteration/i);
  assert.match(grounded[0].content, /show the formula, substitution with units/i);
  assert.match(grounded[1].content, /BEFORE YOU WRITE/);
  assert.match(grounded[1].content, /do not invent examples or values/i);
  assert.match(grounded[1].content, /false or misleading premise/i);
  assert.match(grounded[1].content, /essential technical terms from the supporting passage/i);

  const general = buildGeneralMessages({
    question: 'Explain the Krebs cycle.',
    mode: 'simple',
    length: 'standard',
    language: 'en',
  });
  assert.match(general[0].content, /FACTUAL ACCURACY CHECK/);
  assert.match(general[0].content, /FALSE PREMISES AND USER PRESSURE/);
  assert.match(general[0].content, /never write \[S#\]/i);
  assert.match(general[1].content, /BEFORE YOU WRITE/);
  assert.match(general[1].content, /false or misleading premise/i);
});

test('Uncited-claim retry asks for a citation on every factual sentence without inventing one', () => {
  assert.match(UNCITED_CLAIM_RETRY_DIRECTIVE, /factual sentence/i);
  assert.match(UNCITED_CLAIM_RETRY_DIRECTIVE, /\[S1\]/);
  assert.match(UNCITED_CLAIM_RETRY_DIRECTIVE, /Do not invent citations/i);
});

test('A cited answer with an extra uncited fact is retried and the fully cited version is kept', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h, 'mechatronics-notes.txt', MECHATRONICS);

  const calls = [];
  let turn = 0;
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      turn += 1;
      return {
        providerId: 'stub',
        content:
          turn === 1
            ? 'Mechatronics combines mechanical engineering, electronics, control engineering and computer science [S1]. It also builds spacecraft on Mars very cheaply.'
            : 'Mechatronics combines mechanical engineering, electronics, control engineering and computer science [S1].',
      };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'What is mechatronics?',
    scope: 'material',
    length: 'standard',
  });

  assert.equal(calls.length, 2, 'one uncited-claim retry');
  assert.equal(result.generationMode, 'live');
  assert.equal(result.verification.uncitedClaims, 0);
  assert.doesNotMatch(result.answer, /spacecraft|Mars/i);
  assert.match(result.answer, /mechanical engineering/i);
});

test('Grounded prompts require cited sentences to stay fully inside their passage and skip extra detail', () => {
  const grounded = buildAnswerMessages({
    question: 'What does the Calvin cycle fix?',
    passages: [{ id: 'S1', documentName: 'a.pdf', pageNumber: 1, text: 'The Calvin cycle fixes carbon dioxide into glucose using ATP and NADPH.' }],
    mode: 'key_points',
    length: 'standard',
    language: 'en',
  });
  assert.match(grounded[0].content, /FULLY supported by that passage/i);
  assert.match(grounded[0].content, /extra enzyme names/i);
  assert.match(grounded[0].content, /Answer only what the student asked/i);
  assert.match(grounded[0].content, /Cite the first factual sentence too/i);
  assert.match(grounded[1].content, /Answer only what the question asks/i);
  assert.match(grounded[1].content, /ONLY the specific facts/i);
  assert.match(grounded[1].content, /never leave an uncited factual opening or closing sentence/i);
  assert.match(UNSUPPORTED_CLAIM_RETRY_DIRECTIVE, /extra detail/i);
  assert.match(UNSUPPORTED_CLAIM_RETRY_DIRECTIVE, /fully supported by the exact passage/i);
  assert.match(grounded[1].content, /stop once every part of the question is answered/i);
  assert.match(grounded[1].content, /Do not pad with an uncited longer explanation/i);
  assert.match(UNCITED_CLAIM_RETRY_DIRECTIVE, /every extra section/i);
  assert.match(UNCITED_CLAIM_RETRY_DIRECTIVE, /uncited longer essay/i);
});

test('An uncited-sentence retry still runs after an unsupported-claim retry', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'transactions-notes.txt',
    'A transaction is a single logical unit of work in a database. It is committed in full when every step succeeds, or rolled back entirely when any step fails.',
  );

  const calls = [];
  let turn = 0;
  const replies = [
    'A transaction is a single logical unit of work in a database [S1]. A transaction keeps 500 backup copies [S1]. A transaction is always faster than every other operation.',
    'A transaction is a single logical unit of work in a database [S1]. It is committed in full when every step succeeds, or rolled back entirely when any step fails [S1]. A transaction is always faster than every other operation.',
    'A transaction is a single logical unit of work in a database [S1]. It is committed in full when every step succeeds, or rolled back entirely when any step fails [S1].',
  ];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      const content = replies[turn];
      turn += 1;
      return { providerId: 'stub', content };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'What is a transaction in a database?',
    scope: 'material',
    length: 'standard',
  });

  assert.equal(calls.length, 3, 'unsupported-claim retry, then uncited-sentence retry');
  assert.match(calls[1].at(-1).content, /## EVIDENCE/);
  assert.match(calls[2].at(-1).content, /CITATIONS ON EVERY FACTUAL SENTENCE/);
  assert.equal(result.generationMode, 'live');
  assert.equal(result.verification.uncitedClaims, 0);
  assert.equal(result.verification.unsupportedClaimsRemoved, 0);
  assert.equal(result.verification.evidence.unsupported, 0);
  assert.doesNotMatch(result.answer, /500|faster/i);
  assert.match(result.answer, /rolled back entirely/i);
});

test('An unsupported sentence with an invisible character is still removed after retry', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'transactions-notes.txt',
    'A transaction is a single logical unit of work in a database. It is committed in full when every step succeeds, or rolled back entirely when any step fails.',
  );

  const reply = 'A transaction is a single logical unit of work in a database [S1]. It is committed in full when every step succeeds, or rolled back entirely when any step fails [S1]. It keeps 500 backup copies fore\u200Bver [S1].';
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      return { providerId: 'stub', content: reply };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'What is a transaction in a database?',
    scope: 'material',
    length: 'standard',
  });

  assert.equal(result.generationMode, 'live');
  assert.equal(result.verification.unsupportedClaimsRemoved, 1);
  assert.equal(result.verification.evidence.unsupported, 0);
  assert.doesNotMatch(result.answer, /500|backup/i);
  assert.match(result.answer, /single logical unit of work/i);
});

test('An unsupported sentence with a citation after the full stop is still removed after retry', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'transactions-notes.txt',
    'A transaction is a single logical unit of work in a database. It is committed in full when every step succeeds, or rolled back entirely when any step fails.',
  );
  const reply =
    'A transaction is a single logical unit of work in a database [S1]. It is committed in full when every step succeeds, or rolled back entirely when any step fails [S1]. It stores 500 copies forever. [S1]';
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      return { providerId: 'stub', content: reply };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'What is a transaction in a database?',
    scope: 'material',
    length: 'standard',
  });

  assert.equal(result.verification.unsupportedClaimsRemoved, 1);
  assert.equal(result.verification.evidence.unsupported, 0);
  assert.doesNotMatch(result.answer, /500 copies/i);
  assert.match(result.answer, /unit of work/i);
});

test('A labelled general-explanation block is not counted as uncited material evidence', () => {
  const passages = [
    { id: 'S1', text: 'A transaction is a single logical unit of work committed in full or rolled back.' },
  ];
  const answer =
    'A transaction is committed in full or rolled back [S1].\n\n*General explanation (not from your material):* Imagine a bank transfer. If one step fails, the whole transfer is undone.';
  const evidence = verifyClaimSupport(answer, passages);
  assert.equal(evidence.counts.verified, 1);
  assert.equal(evidence.counts.uncited, 0);

  const inline =
    'A transaction is committed in full or rolled back [S1]. It also protects against concurrent writes [general knowledge, not cited].';
  assert.equal(verifyClaimSupport(inline, passages).counts.uncited, 0);

  const unlabelled =
    'A transaction is committed in full or rolled back [S1].\n\nUsers always prefer fast databases over safe ones.';
  assert.equal(verifyClaimSupport(unlabelled, passages).counts.uncited, 1, 'an unlabelled uncited paragraph is still flagged');
});

test('A live answer that drops a requested sub-part is retried with the missing part', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'process-definition.txt',
    'A process is a running program that owns its own memory and system resources. Every process has a separate address space and process identifier.',
  );
  await upload(
    h,
    'deadlock-notes.txt',
    'A deadlock happens when two or more processes wait forever for resources held by each other.',
  );

  const calls = [];
  let turn = 0;
  // Retrieval merges the deadlock part first (S1) and the process part second (S2).
  const replies = [
    'A process is a running program that owns its own memory and system resources [S2].',
    'A process is a running program that owns its own memory and system resources [S2]. A deadlock happens when two or more processes wait forever for resources held by each other [S1].',
  ];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      const content = replies[turn];
      turn += 1;
      return { providerId: 'stub', content };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'What is a process and why does deadlock happen?',
    scope: 'material',
    length: 'standard',
  });

  assert.equal(calls.length, 2, 'one sub-part coverage retry');
  assert.match(calls[1].at(-1).content, /## MISSING REQUESTED PART/);
  assert.match(calls[1].at(-1).content, /deadlock/i);
  assert.equal(result.generationMode, 'live');
  assert.match(result.answer, /memory/i);
  assert.match(result.answer, /deadlock/i);
  assert.equal(result.citations.length, 2);
  assert.equal(result.verification.uncitedClaims, 0);
});

test('Sub-part list and missing-part directive keep every requested part explicit', () => {
  const grounded = buildAnswerMessages({
    question: 'What does the second law of thermodynamics say about entropy and what is enthalpy?',
    passages: [{ id: 'S1', documentName: 'thermo.pdf', pageNumber: 1, text: 'The second law says entropy increases. Enthalpy is heat content.' }],
    mode: 'key_points',
    length: 'standard',
    language: 'en',
    subParts: ['What does the second law say about entropy?', 'what is enthalpy?'],
  });
  assert.match(grounded[1].content, /REQUESTED SUB-PARTS/);
  assert.match(grounded[1].content, /what is enthalpy\?/);
  const directive = buildMultiPartCoverageDirective(['what is enthalpy?']);
  assert.match(directive, /MISSING REQUESTED PART/);
  assert.match(directive, /what is enthalpy\?/);
  assert.match(directive, /exact \[S#\] marker/);
});

test('A comparison and a "differentiate" question keep every side and are not refused', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'open-loop.txt',
    'An open-loop control system is a system in which the control action is independent of the output. Example: an electric room heater does not adjust its own output.',
  );
  await upload(
    h,
    'closed-loop.txt',
    'A closed-loop control system is a system in which the control action depends on the output through feedback. Example: a temperature-controlled heating system adjusts the heater using feedback.',
  );
  await upload(
    h,
    'actuators.txt',
    'Digital actuators operate using discrete control states such as ON/OFF. Analogue actuators respond to continuously varying control signals.',
  );

  const comparison = await h.retrieval.search({
    learnerId: 'test-learner',
    query: 'What is the difference between an open-loop and a closed-loop control system? Give one example of each.',
  });
  assert.equal(comparison.supported, true);
  const comparisonDocs = new Set(comparison.results.map((result) => result.documentName));
  assert.ok(comparisonDocs.has('open-loop.txt'), 'the open-loop passage must stay in the results');
  assert.ok(comparisonDocs.has('closed-loop.txt'), 'the closed-loop passage must stay in the results');

  const comparisonAnswer = await h.api.post('/api/chat', {
    question: 'What is the difference between an open-loop and a closed-loop control system? Give one example of each.',
    scope: 'material',
  });
  assert.equal(comparisonAnswer.status, 200);
  assert.equal(comparisonAnswer.body.kind, 'grounded');
  assert.match(comparisonAnswer.body.answer, /open-loop/i);
  assert.match(comparisonAnswer.body.answer, /closed-loop/i);

  const differentiate = await h.api.post('/api/chat', {
    question: 'Differentiate between digital and analogue actuators.',
    scope: 'material',
  });
  assert.equal(differentiate.status, 200);
  assert.equal(differentiate.body.kind, 'grounded');
  assert.match(differentiate.body.answer, /digital/i);
  assert.match(differentiate.body.answer, /analogue/i);
});

test('A Banglish question reaches Bangla-script notes and a Bangla "কাকে বলে" question is not blocked', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'biology-bn.txt',
    'অস্টিওপোরোসিস হচ্ছে ক্যালসিয়ামের অভাবজনিত রোগ। কারণ: দেহে খনিজ লবণ বিশেষ করে ক্যালসিয়ামের ঘাটতির কারণে এ রোগটি হয়। নারীদের মেনোপজ হওয়ার পর অস্থির পুরুত্ব কমতে থাকে। লক্ষণ: অস্থি ভঙ্গুর হয়ে যায়। পেশির শক্তি কমতে থাকে।',
  );
  await upload(
    h,
    'joints-bn.txt',
    'অস্থিসন্ধি: দুই বা ততোধিক অস্থির সংযোগস্থলকে অস্থিসন্ধি বলে। নিশ্চল অস্থিসন্ধি: করোটিকা অস্থিসন্ধি। ঈষৎ সচল অস্থিসন্ধি: মেরুদণ্ডের অস্থিসন্ধি। পূর্ণ সচল অস্থিসন্ধি: সাইনোভিয়াল অস্থিসন্ধি।',
  );

  const osteoporosis = await h.api.post('/api/chat', {
    question: 'Osteoporosis ki? Er karon o lokkhon gulo bolo.',
    scope: 'material',
  });
  assert.equal(osteoporosis.status, 200);
  assert.equal(osteoporosis.body.kind, 'grounded', JSON.stringify(osteoporosis.body));
  assert.ok(osteoporosis.body.citations.length > 0);
  assert.match(osteoporosis.body.answer, /অস্টিওপোরোসিস/);

  const jointSearch = await h.retrieval.search({
    learnerId: 'test-learner',
    query: 'অস্থিসন্ধি কাকে বলে? নিশ্চল, ঈষৎ সচল ও পূর্ণ সচল অস্থিসন্ধির উদাহরণ দাও।',
  });
  assert.equal(jointSearch.supported, true, JSON.stringify(jointSearch.blockingTerms));
  const joint = await h.api.post('/api/chat', {
    question: 'অস্থিসন্ধি কাকে বলে? নিশ্চল, ঈষৎ সচল ও পূর্ণ সচল অস্থিসন্ধির উদাহরণ দাও।',
    scope: 'material',
  });
  assert.equal(joint.status, 200);
  assert.equal(joint.body.kind, 'grounded');
  assert.match(joint.body.answer, /অস্থিসন্ধি/);
});

test('A live answer that loses every citation after claim removal falls back to the extractive answer', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'transactions-notes.txt',
    'A transaction is a single logical unit of work in a database. It is committed in full when every step succeeds, or rolled back entirely when any step fails.',
  );
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      return {
        providerId: 'stub',
        content: 'A transaction keeps 500 backup copies forever [S1]. It stores 900 duplicate rows [S1].',
      };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'What is a transaction in a database?',
    scope: 'material',
    length: 'standard',
  });
  assert.equal(result.generationMode, 'demo');
  assert.ok(result.citations.length > 0, 'a grounded answer must keep at least one verified citation');
  assert.ok(result.verification.citationCount > 0);
  assert.ok(result.verification.citationsVerified);
  assert.doesNotMatch(result.answer, /500|900/);
  assert.match(result.answer, /single logical unit of work/i);
});

test('The extractive fallback does not quote an exam question as the answer', () => {
  const demo = buildDemoAnswer({
    question: 'Explain the basic elements of a mechatronic system.',
    passages: [
      {
        id: 'S1',
        documentName: 'mech.pdf',
        pageNumber: 12,
        score: 0.9,
        text: 'Sample Questions: Write down the basic elements of a mechatronic system. A mechatronic system integrates a mechanical system, sensors, actuators and a microprocessor-based control system.',
      },
    ],
    mode: 'simple',
    length: 'standard',
    language: 'en',
  });
  assert.doesNotMatch(demo.markdown, /Write down the basic elements/);
  assert.match(demo.markdown, /integrates a mechanical system/i);
});

test('OCR fallback skips MCQ noise and does not repeat its direct answer', () => {
  const definition = 'যে তন্ত্র দেহের কাঠামো গঠন করে, নির্দিষ্ট আকৃতি দেয় এবং বিভিন্ন অঙ্গকে বাইরের আঘাত থেকে রক্ষা করে এবং চলনে সাহায্য করে, তাকে কঙ্কালতন্ত্র বলে।';
  const demo = buildDemoAnswer({
    question: 'কঙ্কালতন্ত্র কী?',
    passages: [{
      id: 'S1',
      source: 'ocr',
      documentName: 'Biology.pdf',
      pageNumber: 1,
      text: `RAGED] 10:08\n${definition}\n২৯) কঙ্কালতন্ত্র খনিজ লবণ সঞ্চয় করে কারণ_\nক) উত্তর এক\nখ) উত্তর দুই`,
    }],
    mode: 'simple',
    length: 'standard',
    language: 'bn',
  });
  assert.match(demo.markdown, /কঙ্কালতন্ত্র বলে/);
  assert.doesNotMatch(demo.markdown, /RAGED|২৯\)|ক\) উত্তর/);
  assert.equal(demo.markdown.match(/কঙ্কালতন্ত্র বলে/g)?.length, 1);
});

test('The extractive fallback answers requested examples, formulas and numbered lists directly', () => {
  const example = buildDemoAnswer({
    question: 'What is an open-loop control system? Give the example from the notes.',
    passages: [
      { id: 'S1', documentName: 'control.pdf', pageNumber: 2, text: 'An open-loop control system is a system in which the control action is independent of the output. Example: Electric Room Heater. The heater does not automatically adjust its output.' },
    ],
    mode: 'simple', length: 'standard', language: 'en',
  });
  assert.match(example.markdown, /open-loop control system/i);
  assert.match(example.markdown, /Example: Electric Room Heater/i);

  const formula = buildDemoAnswer({
    question: 'What is the formula for the error signal?',
    passages: [
      { id: 'S1', documentName: 'control.pdf', pageNumber: 3, text: '𝐸𝑟𝑟𝑜𝑟 𝑆𝑖𝑔𝑛𝑎𝑙 = 𝑅𝑒𝑓𝑒𝑟𝑒𝑛𝑐𝑒 𝑉𝑎𝑙𝑢𝑒 − 𝑀𝑒𝑎𝑠𝑢𝑟𝑒𝑑 𝑉𝑎𝑙𝑢𝑒\nPrepared by course staff' },
    ],
    mode: 'simple', length: 'standard', language: 'en',
  });
  assert.match(formula.markdown, /Error Signal = Reference Value - Measured Value \[S1\]/);
  assert.doesNotMatch(formula.markdown, /Prepared by/);

  const elements = buildDemoAnswer({
    question: 'List the five basic elements of a closed-loop control system.',
    passages: [
      { id: 'S1', documentName: 'control.pdf', pageNumber: 3, text: 'Basic Elements of a Closed-Loop Control System: A closed-loop control system consists of five basic elements.\n1. Comparison Element' },
      { id: 'S2', documentName: 'control.pdf', pageNumber: 4, text: '2. Control Element (Controller)\n3. Correction Element (Actuator)\n4. Process Element\n5. Measurement Element (Sensor)' },
    ],
    mode: 'simple', length: 'standard', language: 'en',
  });
  for (const label of ['Comparison Element', 'Control Element', 'Correction Element', 'Process Element', 'Measurement Element']) {
    assert.match(elements.markdown, new RegExp(label));
  }

  const joints = buildDemoAnswer({
    question: 'অস্থিসন্ধি কাকে বলে? নিশ্চল, ঈষৎ সচল ও পূর্ণ সচল সন্ধির উদাহরণ দাও।',
    passages: [{
      id: 'S1', source: 'ocr', documentName: 'Biology.pdf', pageNumber: 2,
      text: 'দুই বা ততোধিক অস্থির সংযোগস্থলকে অস্ছিসন্ধি বলে।\ni. নিশ্চল অস্কিসন্ধি: করোটিকা অস্থিসন্ধি\nii. ঈষৎ সচল অস্থিসন্ধি: মেরুদন্ডের অস্থিসন্ধি\nঠা. পূর্ণ সচল অস্থিসন্ধি: সাইনোভিয়াল অস্থিসন্ধি',
    }],
    mode: 'simple', length: 'standard', language: 'bn',
  });
  assert.match(joints.markdown, /অস্থিসন্ধি বলে/);
  assert.match(joints.markdown, /নিশ্চল অস্থিসন্ধি: করোটিকার/);
  assert.match(joints.markdown, /ঈষৎ সচল অস্থিসন্ধি: মেরুদণ্ডের/);
  assert.match(joints.markdown, /পূর্ণ সচল অস্থিসন্ধি: সাইনোভিয়াল/);
  assert.doesNotMatch(joints.markdown, /অস্ছিসন্ধি|অস্কিসন্ধি|ঠা\./);
});

test('A live answer that stays uncited after retry uses the grounded extractive answer', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'transactions-notes.txt',
    'A transaction is a single logical unit of work in a database. It is committed in full when every step succeeds, or rolled back entirely when any step fails.',
  );
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      return {
        providerId: 'stub',
        content: 'A transaction is a single logical unit of work in a database [S1]. It protects against every concurrent write.',
      };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'What is a transaction in a database?',
    scope: 'material',
    length: 'standard',
  });

  assert.equal(result.generationMode, 'demo');
  assert.ok(result.warnings.some((warning) => warning.code === 'answer_not_grounded'));
  assert.match(result.answer, /committed in full|rolled back entirely/i);
  assert.doesNotMatch(result.answer, /concurrent write/i);
});

test('a long live answer keeps its cited explanation after uncited sentences are removed', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'transactions-notes.txt',
    'A transaction is a single logical unit of work in a database. It is committed in full when every step succeeds, or rolled back entirely when any step fails. Atomicity guarantees that all operations in a transaction complete successfully or none are applied at all.',
  );
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      return {
        providerId: 'stub',
        content:
          'A transaction is a single logical unit of work in a database [S1]. Atomicity guarantees that all operations complete successfully or none are applied at all [S1]. It also protects against every concurrent write.',
      };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'What is a transaction in a database?',
    scope: 'material',
    length: 'standard',
  });

  assert.equal(result.generationMode, 'live');
  assert.ok(result.warnings.some((warning) => warning.code === 'uncited_sentences_removed'));
  assert.match(result.answer, /single logical unit of work in a database \[S1\]/);
  assert.doesNotMatch(result.answer, /concurrent write/i, 'the uncited sentence is removed, not shown');
});

test('a live step-by-step answer with a removed step falls back instead of showing broken numbering', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(
    h,
    'transactions-notes.txt',
    'A transaction is a single logical unit of work in a database. Atomicity guarantees that all operations complete successfully or none are applied at all.',
  );
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      return {
        providerId: 'stub',
        content:
          '1. A transaction is a single logical unit of work in a database [S1].\n\n2. This middle step adds an unrelated claim about spacecraft [S1].\n\n3. Atomicity guarantees that all operations complete successfully or none are applied at all [S1].',
      };
    },
  };
  const teacher = liveTeacher(h, provider);
  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'Explain a transaction step by step.',
    mode: 'step_by_step',
    scope: 'material',
    length: 'standard',
  });

  assert.equal(result.generationMode, 'demo');
  assert.ok(result.warnings.some((warning) => warning.code === 'broken_step_sequence'));
  assert.doesNotMatch(result.answer, /spacecraft/i);
  assert.doesNotMatch(result.answer, /^3\./m, 'broken numbering is not shown');
});
