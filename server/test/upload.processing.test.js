/**
 * Upload and processing checks (Phase 2).
 *
 * These cover the behaviours that used to fail silently: progress that was
 * never reported, an upload stuck in "Processing" for ever after a restart, a
 * read that never finishes, and a document that failed to index but still
 * appeared usable.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { makePdf } from '../../scripts/lib/minimal-pdf.mjs';
import { createHarness, createCore } from './helpers/harness.js';
import { ingestMaterial } from '../src/documents/ingest.js';
import { sha256 } from '../src/storage/store.js';

function pageText(n) {
  return `Page ${n}\n\nThe controller compares the measured value with the target and corrects the error on page ${n}.`;
}

/** A PDF whose pages hold one JPEG each and no text layer, like a scan. */
async function scannedPdf(pageCount, width = 400, height = 560) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const jpegs = [];
  for (let i = 1; i <= pageCount; i += 1) {
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#111111';
    ctx.font = '20px sans-serif';
    ctx.fillText('Scanned page ' + i, 30, 50);
    jpegs.push(await canvas.encode('jpeg', 60));
  }

  const objects = [];
  const pageIds = [];
  const contentIds = [];
  const imageIds = [];
  let next = 3;
  for (let i = 0; i < pageCount; i += 1) {
    pageIds.push(next);
    next += 1;
    contentIds.push(next);
    next += 1;
    imageIds.push(next);
    next += 1;
  }
  const total = next - 1;
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] =
    '<< /Type /Pages /Kids [' + pageIds.map((id) => id + ' 0 R').join(' ') + '] /Count ' + pageCount + ' >>';
  jpegs.forEach((jpeg, i) => {
    const content = 'q ' + width + ' 0 0 ' + height + ' 0 0 cm /Im0 Do Q';
    objects[pageIds[i]] =
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + width + ' ' + height + '] /Resources << /XObject << /Im0 ' +
      imageIds[i] +
      ' 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ' +
      contentIds[i] +
      ' 0 R >>';
    objects[contentIds[i]] = '<< /Length ' + Buffer.byteLength(content, 'latin1') + ' >>\nstream\n' + content + '\nendstream';
    objects[imageIds[i]] =
      '<< /Type /XObject /Subtype /Image /Width ' +
      width +
      ' /Height ' +
      height +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
      jpeg.length +
      ' >>\nstream\n' +
      jpeg.toString('latin1') +
      '\nendstream';
  });
  let file = '%PDF-1.4\n';
  const offsets = new Array(total + 1).fill(0);
  for (let n = 1; n <= total; n += 1) {
    offsets[n] = Buffer.byteLength(file, 'latin1');
    if (objects[n] !== undefined) file += n + ' 0 obj\n' + objects[n] + '\nendobj\n';
  }
  const xrefOffset = Buffer.byteLength(file, 'latin1');
  let xref = 'xref\n0 ' + (total + 1) + '\n0000000000 65535 f \n';
  for (let n = 1; n <= total; n += 1) xref += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
  file += xref + 'trailer\n<< /Size ' + (total + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF\n';
  return Buffer.from(file, 'latin1');
}

test('a read publishes progress and clears it when the file is ready', async (t) => {
  const core = await createCore();
  t.after(() => core.close());

  const patches = [];
  const original = core.store.updateMaterial.bind(core.store);
  core.store.updateMaterial = async (id, learnerId, patch) => {
    if (patch?.progress) patches.push(patch.progress);
    return original(id, learnerId, patch);
  };

  const result = await ingestMaterial({
    store: core.store,
    retrieval: core.retrieval,
    config: core.config,
    logger: core.logger,
    learnerId: 'test-learner',
    buffer: makePdf([pageText(1), pageText(2), pageText(3)]),
    filename: 'progress.pdf',
    mimeType: 'application/pdf',
  });

  assert.equal(result.ok, true);
  assert.ok(patches.length >= 2, `expected progress updates, got ${JSON.stringify(patches)}`);
  assert.equal(patches[0].stage, 'reading', 'the first progress report names the read stage');
  assert.ok(patches.some((entry) => entry.stage === 'indexing'), 'the index stage is reported');
  for (const entry of patches) {
    assert.ok(Number.isFinite(entry.percent) && entry.percent >= 0 && entry.percent < 100);
    assert.ok(entry.updatedAt, 'a progress report carries a timestamp');
  }

  const [material] = await core.store.listMaterials('test-learner');
  assert.equal(material.progress, null, 'progress is cleared once the file is ready');
});

test('a scanned file reports each OCR page while it is read', async (t) => {
  const core = await createCore();
  t.after(() => core.close());

  const patches = [];
  const original = core.store.updateMaterial.bind(core.store);
  core.store.updateMaterial = async (id, learnerId, patch) => {
    if (patch?.progress) patches.push(patch.progress);
    return original(id, learnerId, patch);
  };

  // A stand-in OCR engine: it answers page by page and reports each page, so
  // the test watches the plumbing (extract -> ingest -> record), not tesseract.
  const ocr = {
    enabled: true,
    languages: 'eng',
    maxPages: 10,
    scale: 2,
    minConfidence: 60,
    async recognizeMany(images, options) {
      const results = [];
      for (const [index, image] of images.entries()) {
        // A real page takes seconds; the delay keeps the test in the same
        // rhythm, so the 250 ms progress throttle behaves as it does live.
        await new Promise((resolve) => setTimeout(resolve, 320));
        results.push({ pageNumber: image.pageNumber, text: 'Scanned line ' + image.pageNumber + ' on this page.', confidence: 90 });
        if (options?.onPage) await options.onPage({ pageNumber: image.pageNumber, done: index + 1, total: images.length });
      }
      return { available: true, languages: 'eng', results, failed: [] };
    },
  };

  const result = await ingestMaterial({
    store: core.store,
    retrieval: core.retrieval,
    config: core.config,
    logger: core.logger,
    learnerId: 'test-learner',
    buffer: await scannedPdf(2),
    filename: 'scan-progress.pdf',
    mimeType: 'application/pdf',
    ocr,
  });

  assert.equal(result.ok, true);
  assert.equal(result.material.ocr.applied, true);
  const ocrPatches = patches.filter((entry) => entry.stage === 'ocr');
  assert.equal(ocrPatches[0]?.page, 0, 'the scan stage is announced before the first page is read');
  const perPage = ocrPatches.filter((entry) => entry.page > 0);
  assert.deepEqual(perPage.map((entry) => entry.page), [1, 2], 'one progress report per scanned page');
  for (const entry of ocrPatches) {
    assert.ok(entry.percent >= 72 && entry.percent <= 94, 'OCR keeps its own part of the bar');
    assert.equal(entry.pageCount, 2);
  }
});

test('an upload interrupted by a restart is recovered, a live one is left alone', async (t) => {
  const core = await createCore();
  t.after(() => core.close());

  const stuck = await core.store.createMaterial({
    learnerId: 'test-learner',
    name: 'stuck.pdf',
    sizeBytes: 1200,
    kind: 'pdf',
    ext: '.pdf',
    mimeType: 'application/pdf',
    hash: 'a'.repeat(64),
  });
  assert.equal(stuck.status, 'processing');

  await core.store.rewriteCollectionForRepair('materials', (record) => {
    if (record.id !== stuck.id) return false;
    record.updatedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    return true;
  });

  const fresh = await core.store.createMaterial({
    learnerId: 'test-learner',
    name: 'fresh.pdf',
    sizeBytes: 1200,
    kind: 'pdf',
    ext: '.pdf',
    mimeType: 'application/pdf',
    hash: 'b'.repeat(64),
  });

  const changed = await core.store.failStaleProcessing({ olderThanMs: 10 * 60 * 1000 });
  assert.equal(changed, 1);

  const recovered = await core.store.getMaterial(stuck.id, 'test-learner');
  assert.equal(recovered.status, 'failed');
  assert.equal(recovered.progress, null);
  assert.match(recovered.error, /Read again/);

  const running = await core.store.getMaterial(fresh.id, 'test-learner');
  assert.equal(running.status, 'processing', 'a file being read now must not be failed');
});

test('a read that runs too long stops with a clear message and a failed record', async (t) => {
  // OCR that never answers stands in for a page reader that hangs. The image
  // path reaches it directly, so the timeout is the only thing that can end
  // the read.
  const hangingOcr = {
    enabled: true,
    languages: 'eng',
    maxPages: 1,
    minConfidence: 60,
    recognizeMany: () => new Promise(() => {}),
  };
  const h = await createHarness({ env: { upload: { processingTimeoutMs: 30 } }, ocr: hangingOcr });
  t.after(() => h.close());

  const { createCanvas } = await import('@napi-rs/canvas');
  const canvas = createCanvas(40, 40);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 40, 40);
  const png = await canvas.encode('png');

  const res = await h.api.upload('photo.png', png, { mimeType: 'image/png' });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'processing_timeout');
  assert.match(res.body.error.message, /too long/i);
  assert.equal(res.body.material.status, 'failed');
  assert.equal(res.body.material.progress, null);
});

test('a duplicate of a file that is still processing is refused', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const buffer = makePdf([pageText(1)]);
  await h.store.createMaterial({
    learnerId: 'test-learner',
    name: 'already-reading.pdf',
    sizeBytes: buffer.length,
    kind: 'pdf',
    ext: '.pdf',
    mimeType: 'application/pdf',
    hash: sha256(buffer),
  });

  const res = await h.api.upload('again.pdf', buffer, { mimeType: 'application/pdf' });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'duplicate_material');
});

test('two simultaneous uploads of one file leave one record', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const buffer = makePdf([pageText(1)]);
  // The first look finds nothing (as it would when both requests check before
  // either record exists); the second finds the record the other request made.
  const real = h.store.findMaterialByHash.bind(h.store);
  let looks = 0;
  h.store.findMaterialByHash = async (learnerId, hash) => {
    looks += 1;
    if (looks === 1) return null;
    return { id: 'other-request', name: 'first.pdf', sha256: hash };
  };

  const res = await h.api.upload('first.pdf', buffer, { mimeType: 'application/pdf' });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'duplicate_material');

  const list = await h.api.get('/api/materials');
  assert.equal(list.body.materials.length, 0, 'the later record removed itself');
  assert.equal(typeof real, 'function');
});

test('a failed document stays out of search, summary and the index', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const broken = await h.api.upload(
    'broken.pdf',
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'),
    { mimeType: 'application/pdf' },
  );
  assert.equal(broken.status, 422, JSON.stringify(broken.body));
  assert.equal(broken.body.material.status, 'failed');
  assert.match(broken.body.material.error, /corrupt/i);
  const id = broken.body.material.id;

  const scoped = await h.api.get(`/api/materials/search?q=controller&materialIds=${id}`);
  assert.equal(scoped.body.resultCount, 0, 'a failed document is never searched');

  const summary = await h.api.post('/api/summary', { materialIds: [id] });
  assert.equal(summary.status, 422);
  assert.equal(summary.body.error.code, 'no_passages');

  const list = await h.api.get('/api/materials');
  assert.equal(list.body.index.indexedMaterials, 0, 'a failed document is not in the index');
  assert.equal(list.body.materials[0].status, 'failed');
});

test('an empty file and a mislabelled file are refused before a record is made', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const empty = await h.api.upload('empty.pdf', Buffer.alloc(0), { mimeType: 'application/pdf' });
  assert.equal(empty.status, 415);
  assert.equal(empty.body.error.code, 'empty_file');

  const fake = await h.api.upload('fake.pdf', Buffer.from('<html>not a pdf</html>'), {
    mimeType: 'application/pdf',
  });
  assert.equal(fake.status, 415);
  assert.equal(fake.body.error.code, 'unsupported_type');

  const list = await h.api.get('/api/materials');
  assert.equal(list.body.materials.length, 0, 'a refused file leaves no record behind');
});
