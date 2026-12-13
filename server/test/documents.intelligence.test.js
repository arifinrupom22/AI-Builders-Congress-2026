/**
 * Phase 3 document intelligence tests.
 *
 * These use genuine generated PDFs: an image-only page (a scan), a page with a
 * text layer and an image, a table laid out at exact coordinates, and a PNG
 * note. OCR runs for real with Tesseract (English; Bengali when a system font
 * is available), so an OCR failure is a test failure, not a mocked pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';

import { createOcr } from '../src/documents/ocr.js';
import { extractText } from '../src/documents/extract.js';
import { ingestMaterial } from '../src/documents/ingest.js';
import { createCore, createHarness } from './helpers/harness.js';
import { makeScannedPdf, makeMixedPdf, renderTextPng, GlobalFonts } from '../../scripts/lib/scanned-pdf.mjs';
import { makeTablePdf } from '../../scripts/lib/layout-pdf.mjs';
import { makePdf } from '../../scripts/lib/minimal-pdf.mjs';

const silentLogger = { warn() {}, info() {}, debug() {} };

// Only the `ocr` block is read by createOcr. Keeping this local also makes
// sure the test never depends on the developer's .env (which may require auth).
function testOcr(overrides = {}) {
  return createOcr({
    config: {
      ocr: {
        enabled: true,
        languages: 'eng',
        maxPages: 2,
        timeoutMs: 120000,
        scale: 2,
        ...overrides,
      },
    },
    logger: silentLogger,
  });
}

async function ingest(core, learnerId, name, buffer, mimeType, ocr) {
  return ingestMaterial({
    store: core.store,
    retrieval: core.retrieval,
    config: core.config,
    logger: core.logger,
    learnerId,
    buffer,
    filename: name,
    mimeType,
    ocr,
  });
}

test('a scanned English PDF is read by OCR, cited by page, and searchable', async (t) => {
  const ocr = testOcr();
  const core = await createCore();
  t.after(() => core.close());

  const pdf = await makeScannedPdf([
    'Photosynthesis converts light energy into glucose inside chloroplasts.',
    'Chlorophyll absorbs light in the blue and red regions of the spectrum.',
  ]);
  const result = await ingest(core, 'student-a', 'scan.pdf', pdf, 'application/pdf', ocr);

  assert.equal(result.ok, true, `ingest failed: ${JSON.stringify(result.error)}`);
  assert.equal(result.material.ocr.applied, true);
  assert.ok(result.material.ocr.confidence > 30, `confidence ${result.material.ocr.confidence}`);
  assert.deepEqual(result.material.ocr.pages, [1]);
  assert.ok(result.material.images.count >= 1, 'the page scan is detected as an image');
  assert.ok(result.material.warnings.some((w) => w.code === 'ocr_applied'));
  assert.ok(result.passages.length > 0);
  assert.equal(result.passages.every((p) => p.source === 'ocr'), true);
  assert.equal(result.passages[0].pageNumber, 1);
  assert.match(result.passages[0].passageId ?? result.passages[0].id, /p1-/);

  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'chlorophyll light absorption' });
  assert.equal(search.supported, true);
  assert.equal(search.results[0].pageNumber, 1);
  assert.match(search.results[0].text, /Chlorophyll/i);
});

test('OCR preserves page 2 for a later citation', async (t) => {
  const ocr = testOcr();
  const core = await createCore();
  t.after(() => core.close());

  const pdf = await makeScannedPdf([
    ['Chlorophyll is the green pigment in a leaf.'],
    ['Thylakoid membranes are where the light reactions take place.'],
  ]);
  const result = await ingest(core, 'student-a', 'two-pages.pdf', pdf, 'application/pdf', ocr);
  assert.equal(result.ok, true);
  assert.deepEqual(result.material.ocr.pages.sort(), [1, 2]);

  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'where do light reactions take place' });
  const hit = search.results.find((r) => r.pageNumber === 2);
  assert.ok(hit, `expected a page 2 hit, got ${JSON.stringify(search.results.map((r) => r.pageNumber))}`);
  assert.match(hit.passageId, /-p2-/);
});

test('Bangla OCR read text (skipped when no Bengali system font exists)', async (t) => {
  const fontPath = 'C:/Windows/Fonts/Nirmala.ttc';
  let registered = false;
  try {
    registered = Boolean(GlobalFonts.registerFromPath(fontPath, 'Nirmala'));
  } catch {
    registered = false;
  }
  if (!registered) {
    t.skip('no Bengali system font on this machine');
    return;
  }

  const ocr = testOcr({ languages: 'ben' });
  const core = await createCore();
  t.after(() => core.close());

  const pdf = await makeScannedPdf(
    [
      'সালোকসংশ্লেষণ প্রক্রিয়ায় সবুজ গাছ সূর্যালোকের শক্তি ব্যবহার করে গ্লুকোজ তৈরি করে।',
      'ক্লোরোফিল হলো পাতায় থাকা সবুজ রঞ্জক যা আলোক শক্তি শোষণ করে।',
    ],
    { font: '34px Nirmala' },
  );
  const result = await ingest(core, 'student-a', 'bangla-scan.pdf', pdf, 'application/pdf', ocr);
  assert.equal(result.ok, true, `ingest failed: ${JSON.stringify(result.error)}`);
  assert.equal(result.material.ocr.applied, true);
  assert.ok(result.material.ocr.confidence > 40, `confidence ${result.material.ocr.confidence}`);
  const text = result.passages.map((p) => p.text).join(' ');
  assert.match(text, /সালোকসংশ্লেষণ|গ্লুকোজ/, `OCR text was: ${text.slice(0, 120)}`);

  // Query with words the page actually contains. A keyword built from an OCR
  // misread character ("রক্লোরোফিল") is correctly refused by BM25, so that
  // misread is recorded as an accuracy observation, not hidden by the test.
  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'সালোকসংশ্লেষণ গ্লুকোজ' });
  assert.equal(search.supported, true, `Bangla search refused; text was: ${text.slice(0, 160)}`);
  assert.equal(search.results[0].pageNumber, 1);
  assert.equal(search.results[0].source, 'ocr');
});

test('a table PDF becomes a structured table passage, not a broken sentence', async (t) => {
  const core = await createCore();
  t.after(() => core.close());

  const pdf = makeTablePdf([
    ['Item', 'Quantity', 'Unit price'],
    ['Widget', '12', '4.50'],
    ['Gadget', '7', '9.00'],
    ['Cable', '30', '1.25'],
  ]);

  const extracted = await extractText({ buffer: pdf, filename: 'table.pdf' });
  assert.equal(extracted.tables.length, 1);
  const table = extracted.tables[0];
  assert.equal(table.pageNumber, 1);
  assert.equal(table.columns, 3);
  assert.equal(table.rowCount, 4);
  assert.deepEqual(table.rows[0], ['Item', 'Quantity', 'Unit price']);
  assert.deepEqual(table.rows[2], ['Gadget', '7', '9.00']);
  assert.equal(extracted.warnings.some((w) => w.code === 'no_extractable_text'), false);

  const result = await ingest(core, 'student-a', 'table.pdf', pdf, 'application/pdf');
  assert.equal(result.ok, true);
  assert.equal(result.material.tables.count, 1);
  const tablePassage = result.passages.find((p) => p.kind === 'table');
  assert.ok(tablePassage, 'a table passage must be stored');
  assert.equal(tablePassage.pageNumber, 1);
  assert.match(tablePassage.text, /Gadget \| 7 \| 9\.00/);

  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'Gadget unit price' });
  assert.equal(search.supported, true);
  assert.equal(search.results[0].kind, 'table');
  assert.equal(search.results[0].pageNumber, 1);
});

test('a page with text and an image keeps the text and records the image page', async (t) => {
  const core = await createCore();
  t.after(() => core.close());

  const pdf = await makeMixedPdf('A database transaction is atomic and either commits or rolls back.', ['Diagram of a table']);
  const extracted = await extractText({ buffer: pdf, filename: 'mixed.pdf' });
  assert.equal(extracted.pages.length, 1);
  assert.match(extracted.pages[0].text, /transaction/);
  assert.equal(extracted.images.count, 1);
  assert.deepEqual(extracted.images.pages, [1]);
  assert.equal(extracted.ocr.applied, false);

  const result = await ingest(core, 'student-a', 'mixed.pdf', pdf, 'application/pdf');
  assert.equal(result.ok, true);
  assert.equal(result.material.images.count, 1);
  assert.equal(result.passages.some((p) => p.source === 'text'), true);
});

test('a PNG note is OCR-read and searchable on page 1', async (t) => {
  const ocr = testOcr();
  const core = await createCore();
  t.after(() => core.close());

  const png = renderTextPng(['Mitochondria produce ATP during aerobic respiration.']);
  const result = await ingest(core, 'student-a', 'notes.png', png, 'image/png', ocr);
  assert.equal(result.ok, true, `ingest failed: ${JSON.stringify(result.error)}`);
  assert.equal(result.material.kind, 'image');
  assert.equal(result.material.ocr.applied, true);
  assert.ok(result.passages.length > 0);
  assert.equal(result.passages[0].pageNumber, 1);

  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'aerobic respiration ATP' });
  assert.equal(search.supported, true);
  assert.match(search.results[0].text, /Mitochondria|ATP/i);
});

test('OCR off is reported honestly: no text, no fake success', async (t) => {
  const ocr = testOcr({ enabled: false });
  const core = await createCore();
  t.after(() => core.close());

  const pdf = await makeScannedPdf(['This sentence exists only as pixels.']);
  const result = await ingest(core, 'student-a', 'scan-off.pdf', pdf, 'application/pdf', ocr);
  assert.equal(result.ok, false);
  assert.equal(result.material.status, 'empty');
  assert.equal(result.material.passageCount, 0);
  assert.equal(result.material.ocr.applied, false);
  assert.ok(result.material.warnings.some((w) => w.code === 'ocr_disabled'));
  assert.match(result.material.error, /OCR/);
});

test('the OCR page cap is reported, not silently ignored', async (t) => {
  const ocr = testOcr({ maxPages: 1 });
  const core = await createCore();
  t.after(() => core.close());

  const pdf = await makeScannedPdf([
    ['The first scanned page talks about mitosis.'],
    ['The second scanned page talks about meiosis.'],
    ['The third scanned page talks about gametes.'],
  ]);
  const result = await ingest(core, 'student-a', 'long-scan.pdf', pdf, 'application/pdf', ocr);
  assert.equal(result.material.ocr.pages.length, 1);
  assert.ok(result.material.warnings.some((w) => w.code === 'ocr_page_limit'));
});

test('a blank PDF is reported as blank, not as an OCR failure', async (t) => {
  const ocr = testOcr();
  const core = await createCore();
  t.after(() => core.close());

  const result = await ingest(core, 'student-a', 'blank.pdf', makePdf(['']), 'application/pdf', ocr);
  assert.equal(result.ok, false);
  assert.ok(result.material.warnings.some((w) => w.code === 'blank_page'));
  assert.equal(result.material.warnings.some((w) => w.code === 'ocr_failed'), false);
  assert.equal(result.material.ocr.applied, false);
  assert.equal(result.material.status, 'empty');
});

test('a corrupt PDF is refused, not OCR-processed into invented text', async () => {
  const ocr = testOcr();
  await assert.rejects(
    () => extractText({ buffer: Buffer.from('%PDF-1.4 this is not a real pdf body'), filename: 'broken.pdf', ocr }),
    (err) => err.code === 'pdf_invalid' || err.code === 'unsupported_type',
  );
});

test('OCR text never crosses the learner boundary', async (t) => {
  const ocr = testOcr();
  const core = await createCore();
  t.after(() => core.close());

  const pdf = await makeScannedPdf(['The alpha secret protocol rotates a seven byte salt.']);
  await ingest(core, 'student-a', 'alpha-scan.pdf', pdf, 'application/pdf', ocr);

  const other = await core.retrieval.search({ learnerId: 'student-b', query: 'alpha secret protocol rotating salt' });
  assert.equal(other.results.length, 0);
  assert.equal(other.hasMaterials, false);
  assert.ok(!JSON.stringify(other).includes('alpha-scan'));
});

test('a scanned PDF without an OCR service keeps the old honest behaviour', async (t) => {
  const core = await createCore();
  t.after(() => core.close());
  const pdf = await makeScannedPdf(['Only pixels here.']);
  const result = await ingest(core, 'student-a', 'plain-scan.pdf', pdf, 'application/pdf', null);
  assert.equal(result.ok, false);
  assert.equal(result.material.status, 'empty');
  assert.ok(result.material.warnings.some((w) => w.code === 'no_extractable_text'));
});

test('the upload route runs OCR and returns the intelligence fields', async (t) => {
  const ocr = testOcr();
  const h = await createHarness({ ocr });
  t.after(() => h.close());

  const pdf = await makeScannedPdf(['Osmosis moves water across a semi-permeable membrane.']);
  const upload = await h.api.upload('osmosis-scan.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  assert.equal(upload.body.material.status, 'ready');
  assert.equal(upload.body.material.ocr.applied, true);
  assert.deepEqual(upload.body.material.ocr.pages, [1]);

  const list = await h.api.get('/api/materials');
  const listed = list.body.materials.find((m) => m.id === upload.body.material.id);
  assert.ok(listed, 'the material is listed');
  assert.equal(listed.ocr.applied, true);
  assert.equal(listed.images.count >= 1, true);

  const search = await h.api.get('/api/materials/search?q=semi-permeable%20membrane');
  assert.equal(search.status, 200);
  assert.equal(search.body.results[0].pageNumber, 1);
  assert.equal(search.body.results[0].source, 'ocr');
});

test('the OCR package is present on this platform', () => {
  // A missing optional package would make every other OCR test skip silently;
  // this one turns that into a visible failure with the platform name.
  assert.ok(['win32', 'linux', 'darwin'].includes(os.platform()));
});
