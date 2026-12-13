/**
 * Phase 6, Stage 0: figure extraction and storage.
 *
 * These use genuine PDFs written by the existing fixture builders, so the
 * operator-list walk, the crop and the re-encode run for real. No vision model
 * is called anywhere: Stage 0 must not send an image off the server.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { createCanvas } from '@napi-rs/canvas';

import { extractPdfFigures, encodeFigureCrop, collectPageImages } from '../src/documents/figures.js';
import { extractText } from '../src/documents/extract.js';
import { ingestMaterial } from '../src/documents/ingest.js';
import { createCore, createHarness, DEFAULT_LEARNER } from './helpers/harness.js';
import { makeScannedPdf, makeMixedPdf } from '../../scripts/lib/scanned-pdf.mjs';
import { makeTablePdf } from '../../scripts/lib/layout-pdf.mjs';

const LIMITS = {
  maxFigures: 10,
  maxPages: 20,
  minDrawnWidth: 120,
  minDrawnHeight: 90,
  maxSide: 1024,
  maxBytes: 900_000,
  padPoints: 6,
  renderScale: 2,
  vectorFallback: true,
  minPathOps: 5,
  maxTextCharsForVector: 120,
};

test('an embedded image in a text PDF becomes a figure on its page', async () => {
  const pdf = await makeMixedPdf(
    'A database transaction is atomic and either commits or rolls back.',
    ['Diagram of a table'],
  );
  const result = await extractPdfFigures(pdf, { limits: LIMITS });

  assert.equal(result.available, true);
  assert.equal(result.items.length, 1, `expected one figure, got ${result.items.length}`);
  const figure = result.items[0];
  assert.equal(figure.pageNumber, 1);
  assert.equal(figure.figureNumber, 1);
  assert.equal(figure.source, 'raster');
  assert.ok(typeof figure.objectName === 'string' && figure.objectName.length > 0, 'object name is kept');
  assert.equal(figure.mimeType, 'image/png');
  assert.ok(figure.width > 0 && figure.width <= LIMITS.maxSide);
  assert.ok(figure.height > 0 && figure.height <= LIMITS.maxSide);
  assert.match(figure.imageHash, /^[0-9a-f]{64}$/);
  assert.ok(figure.bytes > 0 && figure.bytes <= LIMITS.maxBytes);
  assert.ok(Buffer.isBuffer(figure.buffer) && figure.buffer.length === figure.bytes);
  assert.deepEqual(result.pages, [1]);
});

test('page positions are exact across pages', async () => {
  const pdf = await makeScannedPdf([['First scanned page'], ['Second scanned page']]);
  const result = await extractPdfFigures(pdf, { limits: LIMITS });

  assert.equal(result.items.length, 2);
  assert.deepEqual(
    result.items.map((item) => item.pageNumber),
    [1, 2],
  );
  assert.deepEqual(
    result.items.map((item) => item.figureNumber),
    [1, 2],
  );
  assert.deepEqual(result.pages, [1, 2]);
});

test('the same image on three pages is one stored figure and two duplicates', async () => {
  const pdf = await makeScannedPdf([['Same picture'], ['Same picture'], ['Same picture']]);
  const result = await extractPdfFigures(pdf, { limits: LIMITS });

  assert.equal(result.items.length, 3);
  assert.equal(result.items[0].duplicate, false);
  assert.equal(result.items[1].duplicate, true);
  assert.equal(result.items[2].duplicate, true);
  assert.equal(result.items[1].duplicateOf, 1);
  assert.equal(result.items[2].duplicateOf, 1);
  // The hash is what proves the duplicate, and the crop bytes are identical.
  assert.equal(result.items[0].imageHash, result.items[1].imageHash);
  assert.deepEqual(result.items[0].buffer, result.items[1].buffer);
});

test('the figure cap stops extraction and says so', async () => {
  const pdf = await makeScannedPdf([['Page one'], ['Page two'], ['Page three']]);
  const result = await extractPdfFigures(pdf, { limits: { ...LIMITS, maxFigures: 1 } });

  assert.equal(result.items.length, 1);
  assert.ok(result.warnings.some((warning) => warning.code === 'figure_limit'));
});

test('a drawn image below the minimum size is not a figure', async () => {
  const pdf = await makeMixedPdf('Text only on this page, with one very small drawn image.', ['tiny']);
  const result = await extractPdfFigures(pdf, {
    limits: { ...LIMITS, minDrawnWidth: 1000, minDrawnHeight: 1000 },
  });

  assert.equal(result.items.length, 0);
  assert.ok(result.skipped.some((entry) => entry.reason === 'too_small'));
});

test('an oversized crop is downscaled and re-encoded within the limit', () => {
  const source = createCanvas(2600, 1600);
  const ctx = source.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 2600, 1600);
  ctx.fillStyle = '#2255aa';
  ctx.fillRect(120, 120, 1800, 900);

  const encoded = encodeFigureCrop(
    { createCanvas },
    source,
    { x: 0, y: 0, width: 2600, height: 1600 },
    { ...LIMITS, maxSide: 1024, maxBytes: 300_000 },
  );

  assert.ok(encoded, 'a large but valid crop is encoded');
  assert.ok(encoded.width <= 1024);
  assert.ok(encoded.height <= 1024);
  assert.ok(encoded.bytes <= 300_000);
  assert.match(encoded.imageHash, /^[0-9a-f]{64}$/);
});

test('an invalid or impossible crop is refused, never stored oversized', () => {
  const source = createCanvas(64, 64).getContext('2d').canvas;

  // A degenerate region.
  assert.equal(encodeFigureCrop({ createCanvas }, source, { x: 0, y: 0, width: 4, height: 4 }, LIMITS), null);

  // A region that cannot fit the byte limit even after re-encoding.
  const noisy = createCanvas(900, 700);
  const ctx = noisy.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 900, 700);
  for (let i = 0; i < 4000; i += 1) {
    ctx.fillStyle = `rgb(${(i * 37) % 255}, ${(i * 61) % 255}, ${(i * 97) % 255})`;
    ctx.fillRect((i * 13) % 880, (i * 29) % 680, 20, 20);
  }
  const tiny = encodeFigureCrop({ createCanvas }, noisy, { x: 0, y: 0, width: 900, height: 700 }, {
    ...LIMITS,
    maxBytes: 500,
  });
  assert.equal(tiny, null);
});

test('only image paint operators are collected, with their drawn rectangle', () => {
  const OPS = {
    save: 10,
    restore: 11,
    transform: 12,
    paintFormXObjectBegin: 13,
    paintFormXObjectEnd: 14,
    paintImageXObject: 85,
    paintJpegXObject: 82,
    paintInlineImageXObject: 87,
    constructPath: 91,
    fill: 92,
    stroke: 93,
  };
  const operatorList = {
    fnArray: [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore, OPS.constructPath, OPS.fill],
    argsArray: [[], [200, 0, 0, 100, 50, 20], ['Im0', 200, 100], [], [], []],
  };
  const collected = collectPageImages(operatorList, OPS);
  assert.equal(collected.images.length, 1);
  assert.equal(collected.images[0].objectName, 'Im0');
  assert.equal(collected.images[0].rect.width, 200);
  assert.equal(collected.images[0].rect.height, 100);
  assert.equal(collected.pathOps, 2);
});

test('figure crops are written and read back, and a bad id is refused', async (t) => {
  const core = await createCore();
  t.after(() => core.close());

  const materialId = crypto.randomUUID();
  const figureId = `${materialId}-p1-fig1`;
  const png = createCanvas(32, 32).toBuffer('image/png');

  await core.store.saveFigure(materialId, figureId, png, 'image/png');
  const read = await core.store.readFigure(materialId, figureId, 'image/png');
  assert.deepEqual(Buffer.from(read), Buffer.from(png));

  await core.store.deleteFigure(materialId, figureId);
  await assert.rejects(() => core.store.readFigure(materialId, figureId, 'image/png'));

  await assert.rejects(() => core.store.saveFigure(materialId, '../escape', png, 'image/png'));
});

test('a figure is listed with its page and served only to its owner', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const pdf = await makeMixedPdf('Atomicity means all or nothing.', ['State diagram']);
  const upload = await h.api.upload('figures.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const material = upload.body.material;
  assert.equal(material.figures.count, 1);
  assert.deepEqual(material.figures.pages, [1]);
  assert.equal(material.figures.described, 0, 'Stage 0 describes nothing');
  assert.equal(material.figures.storage, 'disk');

  const list = await h.api.get(`/api/materials/${material.id}/figures`);
  assert.equal(list.status, 200);
  assert.equal(list.body.figureCount, 1);
  assert.equal(list.body.vision.enabled, false);
  const figure = list.body.figures[0];
  assert.match(figure.id, /-p1-fig1$/);
  assert.equal(figure.pageNumber, 1);
  assert.equal(figure.figureNumber, 1);
  assert.equal(figure.imageAvailable, true);
  assert.equal(figure.status, 'pending');
  assert.equal(figure.description, null);

  const response = await fetch(`${h.api.baseUrl}/api/materials/${material.id}/figures/${figure.id}/image`, {
    headers: { 'x-learner-id': DEFAULT_LEARNER },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await response.arrayBuffer()).length > 0);

  // Another learner can see and open nothing of this material.
  assert.equal((await h.api.get(`/api/materials/${material.id}/figures`, 'student-b')).status, 404);
  assert.equal(
    (await h.api.get(`/api/materials/${material.id}/figures/${figure.id}/image`, 'student-b')).status,
    404,
  );
  // An unknown figure id of an owned material is a 404, not another row.
  assert.equal(
    (await h.api.get(`/api/materials/${material.id}/figures/${material.id}-p9-fig9/image`)).status,
    404,
  );
});

test('without durable storage the figure is listed but its image is honestly absent', async (t) => {
  // A full block is supplied because the harness merges the top-level config
  // shallowly; only `storageMode` differs from the tested defaults.
  const h = await createHarness({ env: { figures: { ...LIMITS, enabled: true, storageMode: 'none' } } });
  t.after(() => h.close());

  const pdf = await makeMixedPdf('Indexing is a searchable text layer.', ['Flow chart']);
  const upload = await h.api.upload('no-storage.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const material = upload.body.material;
  assert.equal(material.figures.count, 1);
  assert.equal(material.figures.storage, 'none');
  assert.equal(material.figures.skipped, 1);
  assert.ok(material.warnings.some((warning) => warning.code === 'figures_no_storage'));

  const list = await h.api.get(`/api/materials/${material.id}/figures`);
  assert.equal(list.status, 200);
  assert.equal(list.body.storage, 'none');
  const figure = list.body.figures[0];
  assert.equal(figure.imageAvailable, false);
  assert.equal(figure.reason, 'no_storage');

  const image = await h.api.get(`/api/materials/${material.id}/figures/${figure.id}/image`);
  assert.equal(image.status, 404);
  assert.equal(image.body.error.code, 'figure_image_unavailable');
});

test('tables and OCR keep their old behaviour when figures are extracted', async (t) => {
  const core = await createCore();
  t.after(() => core.close());

  const pdf = makeTablePdf([
    ['Item', 'Quantity', 'Unit price'],
    ['Widget', '12', '4.50'],
    ['Gadget', '7', '9.00'],
  ]);
  const result = await ingestMaterial({
    store: core.store,
    retrieval: core.retrieval,
    config: core.config,
    logger: core.logger,
    learnerId: 'student-a',
    buffer: pdf,
    filename: 'table.pdf',
    mimeType: 'application/pdf',
  });

  assert.equal(result.ok, true);
  assert.equal(result.material.tables.count, 1);
  assert.equal(result.material.figures.count, 0);
  assert.ok(result.passages.some((passage) => passage.kind === 'table'));

  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'Gadget unit price' });
  assert.equal(search.supported, true);
  assert.equal(search.results[0].kind, 'table');
});

test('figure extraction can be switched off without touching the text', async () => {
  const pdf = await makeScannedPdf(['Pixels only, no text layer.']);
  const extracted = await extractText({
    buffer: pdf,
    filename: 'scan.pdf',
    figures: { ...LIMITS, enabled: false },
  });
  assert.equal(extracted.figures.count, 0);
  assert.deepEqual(extracted.figures.items, []);
  assert.equal(extracted.pages.length, 0);
});
