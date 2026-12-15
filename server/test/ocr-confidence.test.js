/**
 * OCR confidence reporting.
 *
 * A scanned page can produce fluent-looking text that is wrong. The pipeline
 * must keep the text (it is still the best evidence available) but tell the
 * student which pages the engine was unsure about, so an answer built on them
 * can be checked against the original image.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';

import { createHarness } from './helpers/harness.js';

function fakeImage() {
  const canvas = createCanvas(600, 200);
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, 600, 200);
  return canvas.toBuffer('image/png');
}

test('a low-confidence OCR page is kept but flagged for review', async (t) => {
  const ocr = {
    enabled: true,
    languages: 'eng',
    maxPages: 10,
    scale: 2,
    timeoutMs: 5000,
    minConfidence: 60,
    async recognizeMany() {
      return {
        available: true,
        languages: 'eng',
        results: [
          {
            pageNumber: 1,
            text: 'A transaction groups several operations into one unit of work so that none of them is applied alone.',
            confidence: 35,
          },
        ],
        failed: [],
      };
    },
  };
  const h = await createHarness({ ocr });
  t.after(() => h.close());

  const upload = await h.api.upload('scanned-page.png', fakeImage(), { mimeType: 'image/png' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  assert.deepEqual(upload.body.material.ocr.lowConfidencePages, [1]);
  assert.equal(upload.body.material.ocr.confidence, 35);
  const warningCodes = upload.body.material.warnings.map((warning) => warning.code ?? warning);
  assert.ok(
    warningCodes.includes('ocr_low_confidence'),
    `warnings should name the low confidence, got ${JSON.stringify(warningCodes)}`,
  );
  assert.ok(upload.body.material.passageCount >= 1, 'the OCR text stays searchable');
});

test('the page review endpoint returns the OCR text with its confidence', async (t) => {
  const ocr = {
    enabled: true,
    languages: 'eng',
    maxPages: 10,
    scale: 2,
    timeoutMs: 5000,
    minConfidence: 60,
    async recognizeMany() {
      return {
        available: true,
        languages: 'eng',
        results: [
          {
            pageNumber: 1,
            text: 'A transaction groups several operations into one unit of work so that none of them is applied alone.',
            confidence: 35,
          },
        ],
        failed: [],
      };
    },
  };
  const h = await createHarness({ ocr });
  t.after(() => h.close());

  const upload = await h.api.upload('review-page.png', fakeImage(), { mimeType: 'image/png' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const review = await h.api.get(`/api/materials/${upload.body.material.id}/pages`);
  assert.equal(review.status, 200, JSON.stringify(review.body));
  assert.equal(review.body.reviewRecommended, true);
  assert.deepEqual(review.body.lowConfidencePages, [1]);
  assert.equal(review.body.pages.length, 1);
  assert.equal(review.body.pages[0].pageNumber, 1);
  assert.equal(review.body.pages[0].confidence, 35);
  assert.equal(review.body.pages[0].lowConfidence, true);
  assert.ok(review.body.pages[0].sources.includes('ocr'));
  assert.match(review.body.pages[0].text, /transaction/i);
});

test('a confident OCR page is not flagged', async (t) => {
  const ocr = {
    enabled: true,
    languages: 'eng',
    maxPages: 10,
    scale: 2,
    timeoutMs: 5000,
    minConfidence: 60,
    async recognizeMany() {
      return {
        available: true,
        languages: 'eng',
        results: [
          {
            pageNumber: 1,
            text: 'Mitochondria produce ATP through aerobic respiration in the cell.',
            confidence: 92,
          },
        ],
        failed: [],
      };
    },
  };
  const h = await createHarness({ ocr });
  t.after(() => h.close());

  const upload = await h.api.upload('clear-page.png', fakeImage(), { mimeType: 'image/png' });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  assert.deepEqual(upload.body.material.ocr.lowConfidencePages, []);
  const warningCodes = upload.body.material.warnings.map((warning) => warning.code ?? warning);
  assert.equal(warningCodes.includes('ocr_low_confidence'), false);
});
