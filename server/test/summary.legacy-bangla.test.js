/**
 * Regression tests for legacy Bengali text layers in Study summary.
 *
 * A legacy-mapped PDF exposes visual-order glyphs such as "েয তন্তৰ্" or
 * "িনিদর্ষ্ট" that look like Bengali but do not read as words. Those pages
 * must never reach a summary, even when they were stored before upload-time
 * quarantine existed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createHarness } from './helpers/harness.js';
import { filterSummaryPassages } from '../src/summary/service.js';

const LEGACY = 'েয তন্তৰ্েদেহর কাঠােমা গঠন কের িনিদর্ষ্ট আকৃিতেদয়। রক্তকণিকা কCালিসয়াম সাহাযC কের।';
const CLEAN_BANGLA = [
  'কঙ্কালতন্ত্র দেহকে নির্দিষ্ট আকৃতি দেয় এবং অঙ্গকে রক্ষা করে।',
  'অস্থিসন্ধি দুই বা ততোধিক অস্থির সংযোগস্থলকে বলে।',
  'ক্যালসিয়াম ও ভিটামিন ডি অস্থি গঠনের জন্য প্রয়োজন।',
].join('\n\n');

test('summary filter drops legacy Bengali and quarantined chunks but keeps clean Bangla', () => {
  const clean = {
    id: 'm1-p1-0',
    materialId: 'm1',
    pageNumber: 1,
    index: 0,
    source: 'ocr',
    text: CLEAN_BANGLA,
  };
  const legacy = {
    id: 'm1-p2-0',
    materialId: 'm1',
    pageNumber: 2,
    index: 0,
    source: 'text',
    text: `${LEGACY} ${LEGACY}`,
  };
  const legacySplit = {
    id: 'm1-p3-0',
    materialId: 'm1',
    pageNumber: 3,
    index: 0,
    source: 'text',
    text: `${LEGACY} ${LEGACY}`.slice(0, 80),
  };
  const quarantined = {
    id: 'm2-p1-0',
    materialId: 'm2',
    pageNumber: 1,
    index: 0,
    source: 'quarantined',
    quarantined: true,
    text: CLEAN_BANGLA,
  };

  const kept = filterSummaryPassages([clean, legacy, legacySplit, quarantined]);
  assert.deepEqual(
    kept.map((passage) => passage.id),
    ['m1-p1-0'],
  );
});

test('summary: legacy Bengali stored before quarantine never appears in the summary', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const learnerId = 'legacy-summary-learner';

  const upload = await h.api.upload('biology-clean.txt', Buffer.from(CLEAN_BANGLA, 'utf8'), {
    mimeType: 'text/plain',
    learnerId,
  });
  assert.equal(upload.status, 201);
  const materialId = upload.body.material.id;
  const stored = await h.store.readPassages(materialId);

  // Simulate an older upload: a ready material with a legacy-mapped page 2
  // stored as ordinary text, before upload-time quarantine was introduced.
  await h.store.savePassages(materialId, [
    ...stored,
    {
      id: `${materialId}-p2-0`,
      materialId,
      documentName: 'biology-clean.txt',
      pageNumber: 2,
      index: 0,
      heading: null,
      text: `${LEGACY} ${LEGACY} ${LEGACY}`,
      charCount: `${LEGACY} ${LEGACY} ${LEGACY}`.length,
      source: 'text',
    },
  ]);
  await h.store.updateMaterial(materialId, learnerId, { pageCount: 2 });
  await h.retrieval.invalidate(learnerId);

  const res = await h.api.post('/api/summary', { materialIds: [materialId], language: 'bn' }, learnerId);
  assert.equal(res.status, 200);

  const combined = [
    res.body.summary,
    JSON.stringify(res.body.pages ?? []),
    JSON.stringify(res.body.citations ?? []),
    JSON.stringify(res.body.keyTerms ?? []),
  ].join('\n');
  assert.equal(combined.includes('িনিদর্ষ্ট'), false, 'legacy visual-order words must be absent');
  assert.equal(combined.includes('েয তন্তৰ্'), false, 'legacy glyph sequences must be absent');
  assert.equal(combined.includes('সাহাযC'), false, 'legacy Latin-inside-Bangla fragments must be absent');
  assert.match(res.body.summary, /কঙ্কালতন্ত্র|অস্থিসন্ধি/, 'clean Bangla from page 1 is still summarised');

  const coverage = res.body.coverage?.[0];
  assert.deepEqual(coverage?.reviewPages, [2], 'the legacy page is reported for review, not silently missing');
  assert.deepEqual(coverage?.processedPages, [1]);
  assert.ok(
    res.body.warnings?.some((warning) => warning.code === 'unprocessed_pages' && warning.pages?.includes(2)),
    'the summary warns that page 2 was left out',
  );
});
