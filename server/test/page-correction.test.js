/**
 * Correcting an extracted page.
 *
 * OCR can read a scan fluently and still be wrong. A correction must replace
 * only that page, keep the original extracted text for comparison, and reach
 * the search index so summaries and AI Teacher answers use the fixed words.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';
import { makePdf } from '../../scripts/lib/minimal-pdf.mjs';

const PAGE_1 = 'Osmosis moves water across a semipermeable membrane from a high to a low concentration.';
const PAGE_2 = 'Mitochondria release energy from glucose during aerobic respiration.';
const CORRECTED =
  'Osmosis is the movement of water through a selectively permeable membrane, from a dilute solution to a concentrated one.';

async function uploadTwoPages(t) {
  const h = await createHarness();
  t.after(() => h.close());
  const upload = await h.api.upload('cells.pdf', makePdf([PAGE_1, PAGE_2]), { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  return { h, id: upload.body.material.id };
}

test('a corrected page replaces its own text and keeps the original', async (t) => {
  const { h, id } = await uploadTwoPages(t);

  const saved = await h.api.put(`/api/materials/${id}/pages/1/text`, { text: CORRECTED });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.match(saved.body.page.text, /selectively permeable/);
  assert.match(saved.body.page.originalText, /semipermeable/);
  assert.deepEqual(saved.body.material.correctedPages, [1]);

  const pages = await h.api.get(`/api/materials/${id}/pages`);
  assert.equal(pages.status, 200);
  const page1 = pages.body.pages.find((page) => page.pageNumber === 1);
  const page2 = pages.body.pages.find((page) => page.pageNumber === 2);
  assert.equal(page1.corrected, true);
  assert.match(page1.text, /selectively permeable/);
  assert.match(page1.originalText, /semipermeable/);
  assert.equal(page2.corrected, false);
  assert.match(page2.text, /Mitochondria/, 'the untouched page keeps its text');
});

test('the corrected text is searchable and the replaced wording is gone', async (t) => {
  const { h, id } = await uploadTwoPages(t);
  await h.api.put(`/api/materials/${id}/pages/1/text`, { text: CORRECTED });

  const found = await h.api.get('/api/materials/search?q=selectively%20permeable%20membrane');
  assert.equal(found.status, 200);
  const hit = found.body.results.find((result) => result.materialId === id);
  assert.ok(hit, `the corrected page should be found, got ${JSON.stringify(found.body.results)}`);
  assert.equal(hit.source, 'corrected');
  assert.equal(hit.pageNumber, 1);

  const old = await h.api.get('/api/materials/search?q=semipermeable');
  assert.equal(
    old.body.results.filter((result) => result.materialId === id).length,
    0,
    'the replaced wording must not answer a search any more',
  );
});

test('the document counts follow the correction', async (t) => {
  const { h, id } = await uploadTwoPages(t);
  const before = await h.api.get(`/api/materials/${id}`);
  await h.api.put(`/api/materials/${id}/pages/1/text`, { text: CORRECTED });
  const after = await h.api.get(`/api/materials/${id}`);

  assert.equal(after.body.material.status, 'ready');
  assert.ok(after.body.material.passageCount >= 1);
  assert.ok(
    after.body.material.passageCount <= before.body.material.passageCount + 2,
    'correcting one page must not duplicate the other pages',
  );
  assert.ok(after.body.material.charCount > 0);
});

test('re-reading a stored PDF preserves page corrections and does not duplicate the material', async (t) => {
  const { h, id } = await uploadTwoPages(t);
  await h.api.put(`/api/materials/${id}/pages/1/text`, { text: CORRECTED });

  const reprocessed = await h.api.post(`/api/materials/${id}/reprocess`);
  assert.equal(reprocessed.status, 200, JSON.stringify(reprocessed.body));
  assert.equal(reprocessed.body.ok, true);
  assert.deepEqual(reprocessed.body.material.correctedPages, [1]);

  const pages = await h.api.get(`/api/materials/${id}/pages`);
  const page1 = pages.body.pages.find((page) => page.pageNumber === 1);
  assert.equal(page1.corrected, true);
  assert.match(page1.text, /selectively permeable/);

  const search = await h.api.get('/api/materials/search?q=selectively%20permeable%20membrane');
  assert.ok(search.body.results.some((result) => result.materialId === id && result.source === 'corrected'));
  const library = await h.api.get('/api/materials');
  assert.equal(library.body.materials.filter((material) => material.id === id).length, 1);
});

test('a legacy Bengali page in an older material is hidden from answers and exposed for correction', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const legacy = ('\u09c7\u09a6\u09b9 \u0995C\u09be\u09b2\u09bf\u09b8\u09bf\u09af\u09bc\u09be\u09ae ').repeat(10) + 'damagedwordmarker';
  const upload = await h.api.upload('legacy-bengali.txt', Buffer.from(legacy, 'utf8'), { mimeType: 'text/plain' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  const id = upload.body.material.id;

  const review = await h.api.get(`/api/materials/${id}/pages`);
  assert.equal(review.body.reviewRecommended, true);
  assert.deepEqual(review.body.quarantinedPages, [1]);
  assert.ok(review.body.pages[0].sources.includes('quarantined'));

  const passages = await h.api.get(`/api/materials/${id}/passages`);
  assert.equal(passages.body.totalPassages, 0);
  const search = await h.api.get('/api/materials/search?q=damagedwordmarker');
  assert.equal(search.body.results.some((result) => result.materialId === id), false);

  const corrected = await h.api.put(`/api/materials/${id}/pages/1/text`, {
    text: 'Chlorophyll is the green pigment in plants that absorbs light energy.',
  });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
  const found = await h.api.get('/api/materials/search?q=chlorophyll%20absorbs%20light');
  assert.ok(found.body.results.some((result) => result.materialId === id && result.source === 'corrected'));
});

test('a page outside the document is refused, not invented', async (t) => {
  const { h, id } = await uploadTwoPages(t);

  const tooHigh = await h.api.put(`/api/materials/${id}/pages/99/text`, { text: 'Anything.' });
  assert.equal(tooHigh.status, 400);
  assert.match(tooHigh.body.error.message, /2 page/);

  const zero = await h.api.put(`/api/materials/${id}/pages/0/text`, { text: 'Anything.' });
  assert.equal(zero.status, 400);

  const huge = await h.api.put(`/api/materials/${id}/pages/1/text`, { text: 'a'.repeat(40001) });
  assert.equal(huge.status, 400);

  const missing = await h.api.put(`/api/materials/${crypto.randomUUID()}/pages/1/text`, { text: 'Anything.' });
  assert.equal(missing.status, 404);
});
