/**
 * Poor-quality text and scanned PDFs.
 *
 * A text layer that is too damaged must not become searchable, and a scanned
 * PDF must say it needs OCR instead of pretending to be study material. Both
 * cases keep the uploaded file: nothing is deleted, and no repair is applied.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { extractText } from '../src/documents/extract.js';
import { createHarness, DEFAULT_LEARNER } from './helpers/harness.js';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

test('a damaged text layer is stored but never indexed or searchable', async () => {
  const harness = await createHarness();
  try {
    // Valid UTF-8, so it is not rejected as binary, but more than 2% of the
    // characters are the replacement/square marks that signal a broken layer.
    const damaged = `${'□□□□□□□□□□ '.repeat(20)}broken text layer`;
    const uploaded = await harness.api.upload('damaged.md', Buffer.from(damaged, 'utf8'), {
      mimeType: 'text/markdown',
    });

    assert.equal(uploaded.status, 422, JSON.stringify(uploaded.body));
    assert.equal(uploaded.body.material.status, 'empty');
    assert.equal(uploaded.body.material.passageCount, 0);
    assert.ok(uploaded.body.material.warnings.some((w) => w.code === 'poor_text_quality'));
    assert.match(uploaded.body.error.message, /damaged|OCR/i);

    const search = await harness.api.get('/api/materials/search?q=broken', DEFAULT_LEARNER);
    assert.equal(search.status, 200);
    assert.equal(search.body.resultCount, 0, 'a damaged file must not answer searches');

    // The original is still there, so a later OCR or re-export can use it.
    const file = await fetch(
      `${harness.api.baseUrl}/api/materials/${uploaded.body.material.id}/file`,
      { headers: { 'x-learner-id': DEFAULT_LEARNER } },
    );
    assert.equal(file.status, 200);
    assert.match(await file.text(), /broken text layer/);
  } finally {
    await harness.close();
  }
});

test('a multi-page Bangla PDF keeps its real page numbers and text', async () => {
  const buffer = fs.readFileSync(path.join(FIXTURES, 'bangla-multipage.pdf'));
  const extracted = await extractText({ buffer, filename: 'bangla-multipage.pdf', mimeType: 'application/pdf' });

  assert.equal(extracted.pageCount, 3);
  assert.equal(extracted.warnings.length, 0);
  assert.equal(extracted.pages.length, 3);
  assert.match(extracted.pages[0].text, /সালোকসংশ্লেষণ/);
  assert.match(extracted.pages[1].text, /ক্লোরোফিল/);
  assert.match(extracted.pages[2].text, /থাইলাকয়েড/);
  assert.notEqual(extracted.pages[0].text, extracted.pages[2].text);
});
