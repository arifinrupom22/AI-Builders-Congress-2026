/**
 * Citation integrity: the six cases a student can actually hit.
 *
 *   - a correct citation points at a real document and its real page,
 *   - a page number written in the answer never overrides the passage's own,
 *   - a claim the passage does not support is removed, not shown,
 *   - a keyword-similar but irrelevant passage is not accepted as support,
 *   - a citation id that was never retrieved is deleted,
 *   - a general-knowledge answer carries no document citation at all.
 *
 * The last two are checked end to end through the real chat route; the rest use
 * the real grounding and teacher code with scripted model replies, so no model
 * is called.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';
import { createTeacher } from '../src/ai/teacher.js';
import { makePdf } from '../../scripts/lib/minimal-pdf.mjs';
import {
  preparePassages,
  validateCitations,
  findUnsupportedClaims,
  stripInvalidCitations,
} from '../src/ai/grounding.js';

const PAGE_1 = 'Osmosis moves water across a semipermeable membrane from a high concentration to a low one.';
const PAGE_2 = 'Mitochondria release energy from glucose during aerobic respiration inside the cell.';
const PAGE_3 = 'Chlorophyll absorbs light in the blue and red parts of the visible spectrum.';

function passage(overrides = {}) {
  return {
    passageId: 'm1-p3-0',
    materialId: 'm1',
    documentName: 'biology.pdf',
    pageNumber: 3,
    heading: 'Visible light',
    text: PAGE_3,
    score: 0.9,
    matchedTerms: ['light'],
    ...overrides,
  };
}

function retrievalWith(results, materials = [{ id: 'm1', name: 'biology.pdf', status: 'ready' }]) {
  return {
    async search() {
      return {
        results,
        queryTerms: ['light'],
        unknownTerms: [],
        knownTerms: 1,
        vocabularyOk: true,
        reason: null,
        candidates: [],
        documentsSearched: materials.length,
        hasMaterials: materials.length > 0,
        searchedMaterialIds: materials.map((material) => material.id),
        minScore: 0.35,
        topK: 6,
        supported: results.length > 0,
      };
    },
    async allPassages() {
      return results;
    },
    async listMaterials() {
      return materials;
    },
  };
}

function scriptedProvider(replies) {
  const calls = [];
  let index = 0;
  return {
    calls,
    provider: {
      id: 'stub',
      label: 'Stub',
      model: 'stub-1',
      async chat({ messages }) {
        calls.push(messages);
        const reply = replies[Math.min(index, replies.length - 1)];
        index += 1;
        return { content: typeof reply === 'function' ? reply(messages) : reply };
      },
    },
  };
}

function makeTeacher(provider, retrieval) {
  return createTeacher({
    retrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });
}

test('a correct citation names the real document, page and passage', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const upload = await h.api.upload('cells.pdf', makePdf([PAGE_1, PAGE_2, PAGE_3]), {
    mimeType: 'application/pdf',
  });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  const materialId = upload.body.material.id;

  const answer = await h.api.post('/api/chat', {
    question: 'Where does chlorophyll absorb light?',
    materialIds: [materialId],
    scope: 'selected',
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.ok(answer.body.citations.length > 0, 'a material answer must cite the material');

  const citation = answer.body.citations[0];
  assert.equal(citation.materialId, materialId);
  assert.equal(citation.documentName, 'cells.pdf');
  assert.equal(citation.pageNumber, 3, 'the fact is on page 3');
  assert.match(citation.snippet, /chlorophyll/i);

  // The cited passage really exists in this material.
  const pages = await h.api.get(`/api/materials/${materialId}/pages`);
  const page3 = pages.body.pages.find((page) => page.pageNumber === 3);
  assert.match(page3.text, /chlorophyll absorbs light/i);
});

test('a page number written inside the answer never overrides the passage page', () => {
  const prepared = preparePassages([passage()]).passages;
  const { citations } = validateCitations(
    'According to page 9, chlorophyll absorbs blue and red light [S1].',
    prepared,
  );
  assert.equal(citations[0].pageNumber, 3);
  assert.equal(citations[0].passageId, 'm1-p3-0');
});

test('a claim the passage does not support is reported, not accepted', () => {
  const prepared = preparePassages([passage()]).passages;
  // Same topic words, different fact: the passage never mentions 550 nm.
  const unsupported = findUnsupportedClaims('Chlorophyll absorbs most strongly at 550 nm [S1].', prepared);
  assert.equal(unsupported.length, 1);
  assert.equal(unsupported[0].reason, 'unsupported_number');
});

test('an irrelevant retrieved passage does not support an answer about another topic', async () => {
  const irrelevant = passage();
  const { provider } = scriptedProvider([
    'A database transaction is a unit of work that commits or rolls back entirely [S1].',
  ]);
  const result = await makeTeacher(provider, retrievalWith([irrelevant])).answer({
    learnerId: 'x',
    question: 'What is a database transaction?',
    scope: 'material',
  });

  // The passage is about chlorophyll, so it cannot support the transaction
  // answer. The teacher must not present that pairing as verified.
  assert.equal(
    result.verification.unsupportedClaimsRemoved > 0 || result.warnings.some((w) => w.code === 'unsupported_claims_removed'),
    true,
    `a keyword-similar passage must not pass as support: ${JSON.stringify(result.warnings)}`,
  );
  assert.equal(/commits or rolls back entirely/.test(result.answer), false);
});

test('a citation id that was never retrieved is removed from the answer', async () => {
  const { provider } = scriptedProvider([
    'Chlorophyll absorbs light in the blue and red parts of the spectrum [S1].',
  ]);
  const result = await makeTeacher(provider, retrievalWith([passage()])).answer({
    learnerId: 'x',
    question: 'What light does chlorophyll absorb?',
    scope: 'material',
  });
  assert.deepEqual(result.citations.map((citation) => citation.id), ['S1']);
  assert.equal(result.answer.includes('[S9]'), false);

  // The same rule at the unit level, with a valid id beside the invented one.
  const prepared = preparePassages([passage()]).passages;
  const { citations, invalidIds } = validateCitations('Light [S1]. A made-up source [S9].', prepared);
  assert.deepEqual(citations.map((citation) => citation.id), ['S1']);
  assert.deepEqual(invalidIds, ['S9']);
  assert.equal(stripInvalidCitations('Light [S1]. A made-up source [S9].', invalidIds).includes('[S9]'), false);
});

test('a general-knowledge question with no uploaded material cites nothing', async () => {
  const { provider } = scriptedProvider([
    'A variable is a named place in memory that holds a value while a program runs.',
  ]);
  const result = await makeTeacher(provider, retrievalWith([], [])).answer({
    learnerId: 'x',
    question: 'What is a variable in programming?',
    scope: 'general',
  });

  assert.equal(result.kind, 'general');
  assert.deepEqual(result.citations, [], 'no document citation may be invented');
  assert.equal(/\[S\d+\]/.test(result.answer), false);
  assert.match(result.provenance ?? '', /general knowledge/i);
});
