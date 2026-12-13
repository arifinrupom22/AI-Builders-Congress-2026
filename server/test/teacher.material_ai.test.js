/**
 * AI Teacher with no uploaded documents.
 *
 * The reported bug: `!search.hasMaterials` returned `no_materials` before the
 * material_ai general-knowledge fallback could run, so a student in
 * "Material + AI teacher" mode could not ask a general educational question
 * until they uploaded a file. These tests pin the corrected order:
 *   - material_ai + empty library + provider -> labelled general answer,
 *   - material_ai + empty library + no provider -> honest no_materials,
 *   - strict material -> never silently uses general knowledge,
 *   - explicit general -> works without retrieval.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeacher } from '../src/ai/teacher.js';

function emptyRetrieval() {
  return {
    async search() {
      return {
        results: [],
        queryTerms: ['actuator'],
        unknownTerms: ['actuator'],
        knownTerms: 0,
        vocabularyOk: false,
        reason: 'empty_index',
        candidates: [],
        documentsSearched: 0,
        hasMaterials: false,
        searchedMaterialIds: [],
        minScore: 0.35,
        topK: 6,
        supported: false,
      };
    },
    async allPassages() {
      return [];
    },
    async listMaterials() {
      return [];
    },
  };
}

function stubProvider(content) {
  const calls = [];
  return {
    calls,
    provider: {
      id: 'stub',
      label: 'Stub',
      model: 'stub-1',
      async chat({ messages }) {
        calls.push(messages);
        return { content, providerId: 'stub' };
      },
    },
  };
}

function makeTeacher({ provider = null, retrieval = emptyRetrieval() } = {}) {
  return createTeacher({
    retrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });
}

const generalAnswer =
  'An actuator is a machine part that turns energy into motion. For example, a motor turns electricity into rotation.';

test('material_ai answers a general question with no uploaded documents', async () => {
  const { provider, calls } = stubProvider(generalAnswer);
  const result = await makeTeacher({ provider }).answer({
    learnerId: 'x',
    question: 'What is an actuator?',
    scope: 'material_ai',
  });

  assert.equal(result.kind, 'general');
  assert.equal(result.scope, 'material_ai');
  assert.equal(result.generationMode, 'live');
  assert.deepEqual(result.citations, [], 'no document citation may be invented');
  assert.ok(result.warnings.some((w) => w.code === 'general_explanation'));
  assert.equal(/\[S\d+\]/.test(result.answer), false);
  assert.equal(calls.length, 1, 'the general model path must run');
  assert.match(result.answer, /actuator/i);
});

test('material_ai with no provider still gives an honest no_materials reply', async () => {
  const result = await makeTeacher({ provider: null }).answer({
    learnerId: 'x',
    question: 'What is an actuator?',
    scope: 'material_ai',
  });

  assert.equal(result.kind, 'no_materials');
  assert.deepEqual(result.citations, []);
});

test('strict material scope never silently uses general knowledge', async () => {
  const { provider, calls } = stubProvider(generalAnswer);
  const result = await makeTeacher({ provider }).answer({
    learnerId: 'x',
    question: 'What is an actuator?',
    scope: 'material',
  });

  assert.equal(result.kind, 'no_materials');
  assert.equal(result.scope, 'material');
  assert.deepEqual(result.citations, []);
  assert.equal(calls.length, 0, 'strict material mode must not call the model');
});

test('explicit general scope works with no uploaded documents', async () => {
  const { provider } = stubProvider(generalAnswer);
  const result = await makeTeacher({ provider }).answer({
    learnerId: 'x',
    question: 'What is an actuator?',
    scope: 'general',
  });

  assert.equal(result.kind, 'general');
  assert.equal(result.scope, 'general');
  assert.deepEqual(result.citations, []);
  assert.match(result.answer, /actuator/i);
});

test('the general answer is labelled and never claims a document source', async () => {
  const { provider } = stubProvider(generalAnswer);
  const result = await makeTeacher({ provider }).answer({
    learnerId: 'x',
    question: 'What is an actuator?',
    scope: 'material_ai',
  });

  const codes = result.warnings.map((w) => w.code);
  assert.ok(codes.includes('general_explanation'));
  assert.ok(codes.includes('answered_outside_material'));
  assert.match(result.provenance, /general knowledge/i);
});
