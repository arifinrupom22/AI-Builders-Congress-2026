import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanOcrText } from '../src/documents/ocr.js';
import { extractKeyTerms, isUsefulKeyTerm } from '../src/ai/keyterms.js';
import { sanitiseSavedSummary } from '../src/routes/summary.js';
import { validateCitations } from '../src/ai/grounding.js';

test('cleanOcrText drops scanner chrome and lone letters but keeps the lesson', () => {
  const raw = [
    'A',
    'RAGED] 10:08',
    'নবম অধ্যায়',
    'অস্থিসন্ধি (Bone Joint) দুই বা ততোধিক অস্থির সংযোগস্থলকে অস্থিসন্ধি বলে।',
    'N',
    'অনলাইন MINUTE',
    'ব্যাচ EET 10:00',
    '= N',
    'en 10:48',
    'সাইনোভিয়াল অস্থিসন্ধি: একটি অস্থিসন্ধিতে দুটি অস্থি মিলিত হয়।',
  ].join('\n');
  const clean = cleanOcrText(raw);
  assert.doesNotMatch(clean, /^A$/m);
  assert.doesNotMatch(clean, /RAGED/);
  assert.doesNotMatch(clean, /অনলাইন MINUTE/);
  assert.doesNotMatch(clean, /EET 10:00/);
  assert.doesNotMatch(clean, /^= N$/m);
  assert.doesNotMatch(clean, /^N$/m);
  assert.match(clean, /নবম অধ্যায়/);
  assert.match(clean, /অস্থিসন্ধি \(Bone Joint\)/);
  assert.match(clean, /সাইনোভিয়াল অস্থিসন্ধি/);
});

test('extractKeyTerms rejects roman numerals, lone Bangla labels and watermark words', () => {
  const passages = [
    {
      id: 'p1',
      documentName: 'Biology.pdf',
      pageNumber: 1,
      text: 'ক) অস্থিসন্ধি ii. সাইনোভিয়াল iii. অস্থিসন্ধি ii. সাইনোভিয়াল\nA\nRAGED] 10:08\nনবম অধ্যায় অস্থিসন্ধি সাইনোভিয়াল',
    },
    {
      id: 'p2',
      documentName: 'Biology.pdf',
      pageNumber: 2,
      text: 'ক) খ) গ) ঘ) অস্থিসন্ধি ii. সাইনোভিয়াল iii. অস্থিসন্ধি ii. সাইনোভিয়াল\nN\nঅনলাইন MINUTE',
    },
  ];
  const terms = extractKeyTerms(passages, { limit: 10, minCount: 2 }).map((t) => t.term);
  assert.ok(terms.includes('অস্থিসন্ধি'));
  for (const junk of ['iii', 'ii', 'ক', 'খ', 'গ', 'ঘ', 'A', 'N', 'অনলাইন', 'MINUTE']) {
    assert.ok(!terms.includes(junk), `junk term leaked: ${junk}`);
  }
  assert.equal(isUsefulKeyTerm('iii'), false);
  assert.equal(isUsefulKeyTerm('গ'), false);
  assert.equal(isUsefulKeyTerm('করো'), false);
  assert.equal(isUsefulKeyTerm('অস্থিসন্ধি'), true);
});

test('citation snippets and old saved summaries show cleaned OCR text and terms', () => {
  const passage = {
    id: 'S1',
    passageId: 'p1',
    materialId: 'm1',
    documentName: 'Biology.pdf',
    pageNumber: 3,
    source: 'ocr',
    text: 'N\nঅনলাইন MINUTE\nব্যাচ EET 10:00\nসরল সাইনোভিয়াল অস্থিসন্ধি: দুটি অস্থি মিলিত হয়ে একটি সন্ধি গঠন করে।',
  };
  const { citations } = validateCitations('Answer [S1].', [passage]);
  assert.ok(!/^N\n/.test(citations[0].snippet));
  assert.match(citations[0].snippet, /^সরল সাইনোভিয়াল অস্থিসন্ধি/);

  const saved = sanitiseSavedSummary({
    summary: 'old',
    citations,
    keyTerms: [
      { term: 'iii' },
      { term: 'গ' },
      { term: 'করো' },
      { term: 'অস্থিসন্ধি' },
    ],
    pages: [{ summary: 'old', citations }],
  });
  assert.deepEqual(saved.keyTerms.map((t) => t.term), ['অস্থিসন্ধি']);
  assert.match(saved.pages[0].citations[0].snippet, /^সরল সাইনোভিয়াল অস্থিসন্ধি/);
  assert.ok(!saved.citations[0].snippet.includes('MINUTE'));
});
