/**
 * Summary organisation styles: whole document, chapter, page, topic, exam.
 *
 * The styles change which unit each summary section covers. They must not
 * change the ground rules: only the selected document is used, every section
 * keeps accurate page ranges, and every citation came from a supplied passage.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePdf } from '../../scripts/lib/minimal-pdf.mjs';
import { createHarness } from './helpers/harness.js';
import { createSummaryService, planPageChunks, planHeadingChunks } from '../src/summary/service.js';

function pageText(n) {
  return [
    `Chapter ${n}`,
    `Chapter ${n} explains one part of the control system in full sentences.`,
    `On page ${n} the controller compares the measured value with the target and corrects the error.`,
    `The final fact on page ${n} is that feedback keeps the output stable under load.`,
  ].join('\n\n');
}

test('page style packs whole pages and covers every page exactly once', async (t) => {
  const h = await createHarness({ env: { retrieval: { summaryChars: 600 } } });
  t.after(() => h.close());
  const pdf = makePdf([pageText(1), pageText(2), pageText(3), pageText(4)]);
  assert.equal((await h.api.upload('paged.pdf', pdf, { mimeType: 'application/pdf' })).status, 201);

  const res = await h.api.post('/api/summary', { length: 'brief', style: 'page' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.style, 'page');
  assert.ok(res.body.pages.length >= 2);
  for (const page of res.body.pages) {
    assert.match(page.sectionTitle, /^Pages? /);
    assert.ok(page.pdfPages.length >= 1);
  }
  const covered = res.body.pages.flatMap((page) => page.pdfPages);
  assert.deepEqual([...new Set(covered)].sort((a, b) => a - b), [1, 2, 3, 4]);
  assert.equal(res.body.stats.passagesUsed, res.body.stats.passagesAvailable);
});

test('chapter style names each chapter it was given', async (t) => {
  const h = await createHarness({ env: { retrieval: { summaryChars: 4000 } } });
  t.after(() => h.close());
  const pdf = makePdf([
    'Chapter one\n\nThe controller compares the measured value with the target and corrects the error.',
    'Chapter two\n\nFeedback keeps the output stable when the load changes during the run.',
  ]);
  assert.equal((await h.api.upload('chapters.pdf', pdf, { mimeType: 'application/pdf' })).status, 201);

  const res = await h.api.post('/api/summary', { length: 'brief', style: 'chapter' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const titles = res.body.pages.map((page) => page.sectionTitle).filter(Boolean);
  assert.ok(titles.some((title) => /chapter one/i.test(title)), `titles: ${titles.join(' | ')}`);
  assert.ok(titles.some((title) => /chapter two/i.test(title)), `titles: ${titles.join(' | ')}`);
});

test('page planning never splits a page between two sections', () => {
  const passages = [
    { pageNumber: 1, text: 'a'.repeat(500) },
    { pageNumber: 1, text: 'b'.repeat(500) },
    { pageNumber: 2, text: 'c'.repeat(500) },
  ];
  const sections = planPageChunks(passages, 900);
  assert.equal(sections.length, 2);
  assert.deepEqual(sections[0].passages.map((p) => p.pageNumber), [1, 1]);
  assert.equal(sections[0].sectionTitle, 'Page 1');
  assert.deepEqual(sections[1].passages.map((p) => p.pageNumber), [2]);
});

test('heading planning keeps a heading group together and labels it', () => {
  const passages = [
    { pageNumber: 1, heading: 'Mitosis', text: 'x'.repeat(200) },
    { pageNumber: 2, heading: 'Mitosis', text: 'y'.repeat(200) },
    { pageNumber: 3, heading: 'Meiosis', text: 'z'.repeat(200) },
  ];
  const sections = planHeadingChunks(passages, 5000);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].sectionTitle, 'Mitosis');
  assert.equal(sections[1].sectionTitle, 'Meiosis');
});

test('whole-document style reads every passage and cites only the uploaded file', async (t) => {
  const h = await createHarness({ env: { retrieval: { summaryChars: 600 } } });
  t.after(() => h.close());
  const upload = await h.api.upload('whole.pdf', makePdf([pageText(1), pageText(2), pageText(3)]), {
    mimeType: 'application/pdf',
  });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  const materialId = upload.body.material.id;

  const res = await h.api.post('/api/summary', { length: 'standard', style: 'overview' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.style, 'overview');
  // Every passage of the document was read, not a sample of it.
  assert.equal(res.body.stats.passagesUsed, res.body.stats.passagesAvailable);
  assert.deepEqual(res.body.stats.documents, ['whole.pdf']);
  // No section heading is invented for a continuous summary.
  assert.equal(
    res.body.pages.every((page) => !page.sectionTitle),
    true,
    `unexpected section titles: ${res.body.pages.map((page) => page.sectionTitle).join(' | ')}`,
  );
  // Every citation points into this document, at a page it really has.
  assert.ok(res.body.citations.length > 0);
  for (const citation of res.body.citations) {
    assert.equal(citation.materialId, materialId);
    assert.equal(citation.documentName, 'whole.pdf');
    assert.ok(citation.pageNumber >= 1 && citation.pageNumber <= 3, `page ${citation.pageNumber}`);
    assert.ok(citation.snippet.length > 0, 'a citation carries the passage text');
  }
});

test('topic style uses the document headings it was given', async (t) => {
  const h = await createHarness({ env: { retrieval: { summaryChars: 4000 } } });
  t.after(() => h.close());
  const pdf = makePdf([
    'Photosynthesis\n\nChlorophyll absorbs light energy inside the chloroplast of a green leaf.',
    'Respiration\n\nMitochondria release energy from glucose during aerobic respiration in the cell.',
  ]);
  const upload = await h.api.upload('topics.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const res = await h.api.post('/api/summary', { length: 'brief', style: 'topic' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.style, 'topic');
  const titles = res.body.pages.map((page) => page.sectionTitle).filter(Boolean);
  assert.ok(titles.some((title) => /photosynthesis/i.test(title)), `titles: ${titles.join(' | ')}`);
  assert.ok(titles.some((title) => /respiration/i.test(title)), `titles: ${titles.join(' | ')}`);
  for (const citation of res.body.citations) {
    assert.equal(citation.materialId, upload.body.material.id);
    assert.ok(/chlorophyll|mitochondria|glucose|energy/i.test(citation.snippet));
  }
});

test('changing the style changes the sections, not the source', async (t) => {
  const h = await createHarness({ env: { retrieval: { summaryChars: 600 } } });
  t.after(() => h.close());
  assert.equal(
    (await h.api.upload('both.pdf', makePdf([pageText(1), pageText(2)]), { mimeType: 'application/pdf' }))
      .status,
    201,
  );

  const overview = await h.api.post('/api/summary', { length: 'brief', style: 'overview' });
  const page = await h.api.post('/api/summary', { length: 'brief', style: 'page' });
  assert.equal(overview.status, 200);
  assert.equal(page.status, 200);
  assert.equal(overview.body.style, 'overview');
  assert.equal(page.body.style, 'page');
  assert.notEqual(overview.body.summary, page.body.summary, 'a different style gives different text');
  assert.ok(page.body.pages.every((entry) => /^Pages? /.test(entry.sectionTitle)));
  // Both answers drew on the same uploaded passages.
  assert.deepEqual(
    [...new Set(overview.body.citations.map((c) => c.materialId))],
    [...new Set(page.body.citations.map((c) => c.materialId))],
  );
});

test('exam style reaches the model prompt without changing the source passages', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const pdf = makePdf([pageText(1)]);
  assert.equal((await h.api.upload('exam.pdf', pdf, { mimeType: 'application/pdf' })).status, 201);

  const calls = [];
  const provider = {
    id: 'fake',
    label: 'Fake',
    model: 'fake-1',
    async chat({ messages }) {
      calls.push(messages[1].content);
      const ids = [...messages[1].content.matchAll(/\[(S\d+)\]/g)].map((match) => match[1]);
      return { content: `**Overview**\nA cited sentence [${ids[0]}].` };
    },
  };
  const service = createSummaryService({
    store: h.store,
    retrieval: h.retrieval,
    provider,
    config: h.config,
    logger: h.logger,
  });
  const result = await service.summarise({ learnerId: 'test-learner', style: 'exam', length: 'brief' });
  assert.equal(result.ok, true);
  assert.equal(result.style, 'exam');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /SUMMARY STYLE: Exam focused/);
  assert.match(calls[0], /exam preparation/i);
  assert.match(calls[0], /file="exam\.pdf"/);
});
