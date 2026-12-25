/**
 * Local (offline) summary quality checks.
 *
 * The offline summary is what a student sees when no AI key is configured or
 * the provider fails, so it must still be a useful study guide: an overview
 * that says what the material is about, key terms with real definitions from
 * the material, and a study order built from the content rather than a file
 * name.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalSummary } from '../src/summary/service.js';
import { extractKeyTerms } from '../src/ai/keyterms.js';

const PASSAGES = [
  {
    id: 'S1',
    materialId: 'm1',
    documentName: 'databases-notes.pdf',
    pageNumber: 1,
    heading: 'Database basics',
    text: 'A relational database is a collection of data organised as tables with rows and columns and related by keys.',
  },
  {
    id: 'S2',
    materialId: 'm1',
    documentName: 'databases-notes.pdf',
    pageNumber: 2,
    heading: 'Keys and transactions',
    text: 'A primary key is a column or set of columns that uniquely identifies each row in a table. A transaction is a unit of work that is either committed in full or rolled back entirely.',
  },
];

test('local summary key terms include a real one-line definition with a citation', () => {
  const keyTerms = extractKeyTerms(PASSAGES).slice(0, 3);
  assert.ok(keyTerms.length >= 1, 'a key term is found');
  const local = buildLocalSummary({
    passages: PASSAGES.map((p) => ({ ...p, idHint: p.id })),
    length: 'standard',
    language: 'en',
    keyTerms,
    documents: ['databases-notes.pdf'],
  });
  assert.match(local.markdown, /\*\*Key terms\*\*/);
  assert.match(local.markdown, /— .+\[S\d+\]/, 'a key term shows its definition and citation');
  assert.doesNotMatch(local.markdown, /databases-notes\.pdf/, 'the local summary body does not leak the file name');
});

test('local summary study order uses headings or key terms instead of a file name', () => {
  const keyTerms = extractKeyTerms(PASSAGES);
  const withHeading = buildLocalSummary({
    passages: PASSAGES.map((p) => ({ ...p, idHint: p.id })),
    length: 'standard',
    language: 'en',
    keyTerms,
    documents: ['databases-notes.pdf'],
  });
  assert.match(withHeading.markdown, /1\. Database basics/);
  assert.match(withHeading.markdown, /2\. Keys and transactions/);

  const noHeading = PASSAGES.map((p, i) => ({ ...p, idHint: `S${i + 1}`, heading: null }));
  const termsNoHeading = extractKeyTerms(noHeading);
  const withoutHeading = buildLocalSummary({
    passages: noHeading,
    length: 'standard',
    language: 'en',
    keyTerms: termsNoHeading,
    documents: ['databases-notes.pdf'],
  });
  assert.match(withoutHeading.markdown, /Start with the key terms/);
  assert.doesNotMatch(withoutHeading.markdown, /databases-notes\.pdf/);
});

test('local summary overview stays non-repetitive with two lead sentences', () => {
  const keyTerms = [];
  const local = buildLocalSummary({
    passages: PASSAGES.map((p) => ({ ...p, idHint: p.id })),
    length: 'detailed',
    language: 'en',
    keyTerms,
    documents: ['databases-notes.pdf'],
  });
  const lines = local.markdown.split('\n');
  const overview = lines[1] ?? '';
  const bullets = lines.filter((line) => line.startsWith('- '));
  assert.ok(overview.includes('[S1]'), 'overview is cited');
  assert.ok(
    !bullets.some((bullet) => overview.includes(bullet.slice(2).replace(/\s*\[S\d+\]$/, '').trim())),
    'no overview sentence is repeated as a bullet',
  );
});
