/**
 * Bangla text through extraction and OCR.
 *
 * Two rules are checked with real data:
 *   - the PDF text layer keeps Bangla words whole, including their vowel signs,
 *   - OCR output has no space inserted between a consonant and its vowel sign,
 *     which would split a word into pieces no search could match.
 *
 * This is not an accuracy score. The real Tesseract Bengali model was not run
 * here (its download needs network), so no percentage is claimed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractText, hasLegacyBanglaMapping, legacyBanglaPagesFromPassages } from '../src/documents/extract.js';
import { repairBanglaSpacing } from '../src/documents/ocr.js';

const here = path.dirname(fileURLToPath(import.meta.url));

test('a Bangla PDF text layer keeps its words and vowel signs intact', async () => {
  const buffer = await fs.readFile(path.join(here, 'fixtures', 'bangla-text-layer.pdf'));
  const result = await extractText({ buffer, filename: 'bangla.pdf' });
  const text = result.pages.map((page) => page.text).join('\n');

  assert.equal(result.language, 'bn');
  assert.match(text, /সালোকসংশ্লেষণ/);
  // No space may appear between a consonant and its vowel sign.
  assert.equal(/[\u0980-\u09FF]\s[\u09BE-\u09CD]/.test(text), false, text);
  // Page order is preserved and every page keeps its own number.
  assert.deepEqual(
    result.pages.map((page) => page.pageNumber),
    result.pages.map((page, index) => index + 1),
  );
});

test('OCR spacing before a Bangla vowel sign is repaired', () => {
  // A space inserted between a consonant and its matra, hasant, anusvara or
  // nukta is always noise: none of those marks can start a word.
  assert.equal(repairBanglaSpacing('স া'), 'সা');
  assert.equal(repairBanglaSpacing('ক ্'), 'ক্');
  assert.equal(repairBanglaSpacing('ল ো'), 'লো');
  assert.equal(repairBanglaSpacing('স ং'), 'সং');
});

test('a space between two Bangla consonants is left alone', () => {
  // "সালো ক" may be a wrong split, but joining it needs a dictionary. This
  // repair never guesses which adjacent letters are one word.
  assert.equal(repairBanglaSpacing('সালো ক'), 'সালো ক');
});

test('repair never changes English text or spaces between real words', () => {
  const english = 'Photosynthesis happens in the chloroplast, so the leaf makes glucose.';
  assert.equal(repairBanglaSpacing(english), english);
  assert.equal(repairBanglaSpacing('সালোকসংশ্লেষণ একটি প্রক্রিয়া'), 'সালোকসংশ্লেষণ একটি প্রক্রিয়া');
});

test('legacy Bengali font mappings are detected without flagging normal Bengali', () => {
  const damaged = ('\u09c7\u09a6\u09b9 \u0995C\u09be\u09b2\u09bf\u09b8\u09bf\u09af\u09bc\u09be\u09ae ').repeat(10);
  const normal = ('\u09b8\u09be\u09b2\u09cb\u0995\u09b8\u0982\u09b6\u09cd\u09b2\u09c7\u09b7\u09a3 \u0989\u09a6\u09cd\u09ad\u09bf\u09a6\u09c7\u09b0 \u0996\u09be\u09a6\u09cd\u09af \u09a4\u09c8\u09b0\u09bf \u0995\u09b0\u09be\u09b0 \u09aa\u09cd\u09b0\u0995\u09cd\u09b0\u09bf\u09af\u09bc\u09be ').repeat(3);

  assert.equal(hasLegacyBanglaMapping(damaged), true);
  assert.equal(hasLegacyBanglaMapping(normal), false);
});

test('legacy detection joins old passage chunks but leaves learner-corrected pages alone', () => {
  const legacy = ('\u09c7\u09a6\u09b9 \u0995C\u09be\u09b2\u09bf\u09b8\u09bf\u09af\u09bc\u09be\u09ae ').repeat(10);
  const split = Math.floor(legacy.length / 2);
  const oldPassages = [
    { pageNumber: 7, index: 0, source: 'text', text: legacy.slice(0, split) },
    { pageNumber: 7, index: 1, source: 'text', text: legacy.slice(split) },
  ];
  assert.deepEqual([...legacyBanglaPagesFromPassages(oldPassages)], [7]);
  assert.deepEqual(
    [...legacyBanglaPagesFromPassages([{ pageNumber: 7, index: 0, source: 'corrected', text: legacy }])],
    [],
  );
});
