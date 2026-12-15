/**
 * Summary source isolation (Phase 1).
 *
 * A summary must describe only the document that was selected, must keep two
 * documents apart even when they share a file name, must name pages that could
 * not be read, and must report a document id that no longer exists instead of
 * silently summarising the rest.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { makePdf } from '../../scripts/lib/minimal-pdf.mjs';
import { createHarness } from './helpers/harness.js';
import { createSummaryService } from '../src/summary/service.js';

const BIOLOGY = [
  'Photosynthesis is the process by which green plants convert light energy into chemical energy stored in glucose.',
  '',
  'The light-dependent reactions take place in the thylakoid membrane of the chloroplast and produce ATP and NADPH.',
  '',
  'Chlorophyll is the green pigment that absorbs light most strongly in the blue and red parts of the spectrum.',
  '',
  'The Calvin cycle fixes carbon dioxide into glucose using ATP and NADPH inside the chloroplast.',
].join('\n');

const DATABASES = [
  'A database transaction is a unit of work that must either complete entirely or leave no effect at all.',
  '',
  'The isolation level decides how concurrent transactions may overlap and which anomalies they can see.',
  '',
  'A write-ahead log records every change before it is applied to the data file on disk.',
  '',
  'An index speeds up lookups but must be updated on every write to the table.',
].join('\n');

const BIOLOGY_WORDS = /photosynthesis|chlorophyll|chloroplast|calvin/i;
const DATABASE_WORDS = /transaction|isolation|write-ahead|index/i;

async function uploadText(h, name, text) {
  const res = await h.api.upload(name, Buffer.from(text, 'utf8'), { mimeType: 'text/plain' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.material;
}

test('a summary of one document never mentions another document\'s topic', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'biology.txt', BIOLOGY);
  const databases = await uploadText(h, 'databases.txt', DATABASES);

  const bio = await h.api.post('/api/summary', {
    materialIds: [biology.id],
    length: 'detailed',
    style: 'overview',
  });
  assert.equal(bio.status, 200);
  assert.deepEqual(bio.body.stats.documents, ['biology.txt']);
  assert.ok(bio.body.citations.length > 0);
  for (const citation of bio.body.citations) {
    assert.equal(citation.materialId, biology.id);
    assert.equal(citation.documentName, 'biology.txt');
  }
  assert.match(bio.body.summary, BIOLOGY_WORDS);
  assert.doesNotMatch(bio.body.summary, DATABASE_WORDS, 'biology summary leaked database content');
  for (const term of bio.body.keyTerms) {
    assert.equal(term.documentName, 'biology.txt');
  }

  const db = await h.api.post('/api/summary', {
    materialIds: [databases.id],
    length: 'detailed',
    style: 'overview',
  });
  assert.equal(db.status, 200);
  assert.deepEqual(db.body.stats.documents, ['databases.txt']);
  for (const citation of db.body.citations) {
    assert.equal(citation.materialId, databases.id);
  }
  assert.doesNotMatch(db.body.summary, BIOLOGY_WORDS, 'database summary leaked biology content');
  assert.doesNotMatch(db.body.summary, new RegExp(biology.id), 'the other material id appeared in the text');
});

test('two uploads with the same file name stay two separate summaries', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'notes.txt', BIOLOGY);
  const databases = await uploadText(h, 'notes.txt', DATABASES);

  const res = await h.api.post('/api/summary', { length: 'detailed', style: 'overview' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.stats.documents.length, 2, 'both uploads must be counted as documents');

  const documentIds = new Set(res.body.pages.map((page) => page.documentId));
  assert.equal(documentIds.size, 2, `pages shared one document id: ${[...documentIds]}`);
  assert.deepEqual([...documentIds].sort(), [biology.id, databases.id].sort());

  // Every page may cite only its own upload.
  for (const page of res.body.pages) {
    assert.ok(page.citations.length > 0, `summary page ${page.page} made no citation`);
    for (const citation of page.citations) {
      assert.equal(citation.materialId, page.documentId, 'a page cited another upload');
    }
  }
  // The two topics are in the combined text, each under its own section.
  assert.match(res.body.summary, BIOLOGY_WORDS);
  assert.match(res.body.summary, DATABASE_WORDS);
  assert.equal(res.body.verification.unsupported, 0);
});

test('a page with no readable text is named in a warning and not cited', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const pdf = makePdf([
    '',
    'The controller compares the measured value with the target and corrects the error every cycle.',
    'Feedback keeps the output stable when the load changes during the run of the system.',
  ]);
  const upload = await h.api.upload('control.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const res = await h.api.post('/api/summary', { length: 'brief', style: 'page' });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const warning = res.body.warnings.find((entry) => entry.code === 'missing_pages');
  assert.ok(warning, `expected a missing_pages warning, got ${JSON.stringify(res.body.warnings)}`);
  assert.deepEqual(warning.pages, [1]);
  const covered = res.body.pages.flatMap((page) => page.pdfPages ?? []);
  assert.equal(covered.includes(1), false, 'page 1 has no text and must not be reported as covered');
  for (const citation of res.body.citations) {
    assert.ok(citation.pageNumber >= 2, `cited unreadable page ${citation.pageNumber}`);
  }
});

test('a claim the cited passage does not support is flagged, not shown as sourced', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'biology.txt', BIOLOGY);

  // A model that cites a real passage but states a quantity that passage never
  // contains. The id check passes; the claim check must not.
  const provider = {
    id: 'fake',
    label: 'Fake model',
    model: 'fake-1',
    async chat({ messages }) {
      const ids = [...messages[1].content.matchAll(/\[(S\d+)\]/g)].map((match) => match[1]);
      return {
        content: `**Overview**\nGreen plants use 5000 units of light energy to store 12 moles of ATP [${ids[0]}].`,
      };
    },
  };
  const service = createSummaryService({
    store: h.store,
    retrieval: h.retrieval,
    provider,
    config: h.config,
    logger: h.logger,
  });

  const result = await service.summarise({
    learnerId: 'test-learner',
    materialIds: [biology.id],
    length: 'brief',
  });
  assert.equal(result.ok, true);
  assert.ok(result.verification.unsupported >= 1, `verification: ${JSON.stringify(result.verification)}`);
  const warning = result.warnings.find((entry) => entry.code === 'summary_claim_unsupported');
  assert.ok(warning, `expected a summary_claim_unsupported warning, got ${JSON.stringify(result.warnings)}`);
  assert.ok(warning.claims.some((claim) => /5000/.test(claim.text)), 'the unsupported sentence is named');
});

test('a document id that no longer exists is reported, not silently dropped', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'biology.txt', BIOLOGY);
  const staleId = '00000000-0000-4000-8000-000000000000';

  const res = await h.api.post('/api/summary', {
    materialIds: [biology.id, staleId],
    length: 'brief',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(
    res.body.warnings.some((entry) => entry.code === 'material_not_found'),
    `expected a material_not_found warning, got ${JSON.stringify(res.body.warnings)}`,
  );
  assert.deepEqual(res.body.stats.documents, ['biology.txt']);
  for (const citation of res.body.citations) {
    assert.equal(citation.materialId, biology.id);
  }

  const onlyStale = await h.api.post('/api/summary', { materialIds: [staleId], length: 'brief' });
  assert.equal(onlyStale.status, 422);
  assert.equal(onlyStale.body.error.code, 'material_not_found');
});
