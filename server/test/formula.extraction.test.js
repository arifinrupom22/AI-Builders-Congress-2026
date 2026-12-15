/**
 * Mathematical text through the extraction pipeline.
 *
 * A real PDF stores a power as a separate, smaller text run on a raised
 * baseline. Before this test set, grouping by baseline put "E = mc" and "2" on
 * two lines, so the equation could not be read or cited as one formula.
 *
 * These tests use real PDF bytes (a minimal writer with exact x/y/size) and the
 * real extractor. They do not claim that OCR can read a photographed equation;
 * that is a separate, weaker path and is reported with its confidence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRunsPdf } from '../../scripts/lib/layout-pdf.mjs';
import { mergeScriptRuns, scriptRun } from '../src/documents/mathtext.js';
import { extractText } from '../src/documents/extract.js';

async function pageText(runs) {
  const result = await extractText({ buffer: makeRunsPdf(runs), filename: 'formula.pdf' });
  assert.equal(result.pages.length, 1);
  return result.pages[0].text;
}

test('a raised power run stays on its own line as a superscript', async () => {
  const text = await pageText([
    { text: 'E = mc', x: 72, y: 700, size: 11 },
    { text: '2', x: 110, y: 706, size: 7 },
    { text: 'This equation relates mass to energy.', x: 72, y: 680, size: 11 },
  ]);
  assert.match(text, /E = mc\u00b2/, `got: ${JSON.stringify(text)}`);
  assert.match(text, /This equation relates mass to energy\./);
});

test('a lowered index run becomes a real subscript', async () => {
  const text = await pageText([
    { text: 'H', x: 72, y: 650, size: 11 },
    { text: '2', x: 79, y: 644, size: 7 },
    { text: 'O', x: 86, y: 650, size: 11 },
  ]);
  assert.match(text, /H\u2082O/, `got: ${JSON.stringify(text)}`);
});

test('a standard power in brackets keeps its brackets and exponent', async () => {
  const text = await pageText([
    { text: '(A + B)', x: 72, y: 600, size: 11 },
    { text: '2', x: 119, y: 606, size: 7 },
    { text: '= A', x: 128, y: 600, size: 11 },
    { text: '2', x: 152, y: 606, size: 7 },
    { text: '+ 2AB + B', x: 161, y: 600, size: 11 },
    { text: '2', x: 216, y: 606, size: 7 },
  ]);
  assert.equal(text, '(A + B)\u00b2 = A\u00b2 + 2AB + B\u00b2');
});

test('plain mathematical symbols in the text layer are preserved unchanged', async () => {
  const text = await pageText([
    { text: 'a/b + x*y = z', x: 72, y: 550, size: 11 },
    { text: 'An operator such as + or - keeps its meaning.', x: 72, y: 530, size: 11 },
  ]);
  assert.match(text, /a\/b \+ x\*y = z/);
  assert.match(text, /\+ or -/);
});

test('a small line far from the formula is not merged into it', async () => {
  const text = await pageText([
    { text: 'Force equals mass times acceleration.', x: 72, y: 500, size: 11 },
    // A page number: small, but far below, so it stays its own line.
    { text: '12', x: 300, y: 440, size: 7 },
  ]);
  assert.match(text, /Force equals mass times acceleration\./);
  assert.match(text, /\n12$/);
  assert.equal(text.includes('acceleration.\u00b9\u00b2'), false);
});

test('a letter with no Unicode superscript is written as an explicit power', () => {
  assert.equal(scriptRun('2', 'super'), '\u00b2');
  assert.equal(scriptRun('n', 'super'), '\u207f');
  assert.equal(scriptRun('k', 'super'), '^(k)');
  assert.equal(scriptRun('x', 'sub'), '\u2093');
  assert.equal(scriptRun('ab', 'sub'), '_(ab)');
});

test('merging keeps unrelated lines and their order', () => {
  const lines = [
    { y: 700, size: 11, parts: [{ x: 72, width: 30, size: 11, str: 'First line' }] },
    { y: 690, size: 11, parts: [{ x: 72, width: 30, size: 11, str: 'Second line' }] },
  ];
  const merged = mergeScriptRuns(lines);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].parts.map((part) => part.str).join(''), 'First line');
  assert.equal(merged[1].parts.map((part) => part.str).join(''), 'Second line');
});
