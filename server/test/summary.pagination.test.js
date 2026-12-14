/**
 * Long-document summary: complete coverage and summary pagination.
 *
 * The reported limitation: `selectSpread` sampled passages when a document was
 * longer than the summary budget, so later pages could be dropped. These tests
 * upload a real multi-page PDF and check that the new chunk pipeline processes
 * every passage, keeps original PDF page ranges, and returns summary pages the
 * UI can page through without regenerating the document.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePdf } from '../../scripts/lib/minimal-pdf.mjs';
import { createHarness } from './helpers/harness.js';
import { createSummaryService } from '../src/summary/service.js';

function pageText(n) {
  const lines = [];
  lines.push(`Chapter ${n} explains a distinct part of the control system with full sentences.`);
  for (let i = 0; i < 12; i += 1) {
    lines.push(
      `On page ${n} point ${i + 1}, the controller compares the measured value with the target and corrects the error.`,
    );
  }
  lines.push(`The final fact on page ${n} is that feedback keeps the output stable under load.`);
  return lines.join('\n\n');
}

test('a multi-page document is summarised in sequential pages that cover every passage', async (t) => {
  const h = await createHarness({ env: { retrieval: { summaryChars: 900 } } });
  t.after(() => h.close());

  const pdf = makePdf([pageText(1), pageText(2), pageText(3), pageText(4)]);
  const upload = await h.api.upload('control-systems.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const res = await h.api.post('/api/summary', { length: 'standard' });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const { pages, summary, stats, citations } = res.body;
  assert.ok(Array.isArray(pages), 'the API returns summary pages');
  assert.ok(pages.length >= 2, `a long document must paginate, got ${pages.length} page(s)`);

  pages.forEach((page, index) => {
    assert.equal(page.page, index + 1, 'summary page numbers are sequential');
    assert.equal(page.total, pages.length);
    assert.ok(page.summary.length > 0, 'every summary page has content');
    assert.ok(page.pageRange, 'every summary page names its original PDF pages');
    assert.ok(page.pageRange.from >= 1 && page.pageRange.to <= 4);
    assert.ok(page.pageRange.from <= page.pageRange.to);
  });

  // The last page of the document must be represented, not sampled away.
  assert.equal(pages.at(-1).pageRange.to, 4, 'the final original page must be summarised');

  // Complete coverage: every indexed passage was processed exactly once.
  assert.equal(stats.complete, true);
  assert.equal(stats.chunksFailed, 0);
  assert.equal(stats.passagesUsed, stats.passagesAvailable);
  assert.equal(stats.summaryPages, pages.length);

  // Section headings in the combined summary name the document each part came
  // from, and unique citation ids.
  assert.match(summary, /## control-systems\.pdf \(part 1 of \d+\)/);
  assert.match(summary, /## control-systems\.pdf \(part 2 of \d+\)/);
  const ids = citations.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'citation ids are unique across summary pages');
});

test('a failed section is reported, not hidden as a complete summary', async (t) => {
  const h = await createHarness({ env: { retrieval: { summaryChars: 900 } } });
  t.after(() => h.close());

  const pdf = makePdf([pageText(1), pageText(2), pageText(3), pageText(4)]);
  const upload = await h.api.upload('control-failure.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const failingProvider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      throw new Error('The AI provider rate limit was reached.');
    },
  };
  const service = createSummaryService({
    store: h.store,
    retrieval: h.retrieval,
    provider: failingProvider,
    config: h.config,
    logger: { info() {}, warn() {}, debug() {}, error() {} },
  });

  const result = await service.summarise({ learnerId: 'test-learner' });
  assert.equal(result.ok, true);
  assert.equal(result.stats.complete, false, 'a failed chunk means the summary is not complete');
  assert.ok(result.stats.chunksFailed >= 1);
  assert.ok(result.warnings.some((w) => w.code === 'summary_chunk_failed'));
  assert.ok(result.pages.length >= 2, 'a local section summary still covers the whole document');
  assert.equal(result.stats.passagesUsed, result.stats.passagesAvailable);
});

test('summary pagination metadata keeps summary pages and PDF pages distinct', async (t) => {
  const h = await createHarness({ env: { retrieval: { summaryChars: 700 } } });
  t.after(() => h.close());

  const pdf = makePdf([pageText(1), pageText(2), pageText(3), pageText(4)]);
  const upload = await h.api.upload('paged.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const res = await h.api.post('/api/summary', { length: 'brief' });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const { pages } = res.body;
  const ranges = pages.map((p) => p.pageRange);
  assert.ok(ranges.length >= 2);
  // Summary page 1 covers the start of the PDF, not PDF page 2.
  assert.equal(ranges[0].from, 1);
  // Original pages never exceed the real document.
  for (const range of ranges) assert.ok(range.to <= 4);
});

test('a summary of several documents gives each document its own section', async (t) => {
  // Mixing documents in one call made the model summarise the one it found most
  // interesting and leave the others out, while the header still claimed every
  // selected document had been covered.
  const h = await createHarness({ env: { retrieval: { summaryChars: 3000 } } });
  t.after(() => h.close());

  const first = makePdf([pageText(1)]);
  const second = makePdf([
    'Chapter 1 explains photosynthesis in plants with full sentences.\n\nChlorophyll absorbs light so the plant can make glucose from carbon dioxide and water.',
  ]);
  assert.equal((await h.api.upload('control-systems.pdf', first, { mimeType: 'application/pdf' })).status, 201);
  assert.equal((await h.api.upload('photosynthesis.pdf', second, { mimeType: 'application/pdf' })).status, 201);

  const res = await h.api.post('/api/summary', { length: 'brief' });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const documents = res.body.pages.map((page) => page.document);
  assert.deepEqual(new Set(documents), new Set(['control-systems.pdf', 'photosynthesis.pdf']));
  assert.match(res.body.summary, /## control-systems\.pdf/);
  assert.match(res.body.summary, /## photosynthesis\.pdf/);
});
