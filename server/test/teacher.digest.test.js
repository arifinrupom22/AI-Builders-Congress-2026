import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMaterialDigest, isDigestRequest } from '../src/ai/demoTeacher.js';

const passages = [
  {
    id: 'p1',
    passageId: 'p1',
    materialId: 'm1',
    documentName: 'database-notes.md',
    pageNumber: 1,
    heading: 'Tables',
    text: 'A table stores rows, and each row has a primary key that identifies it uniquely. A foreign key links one table to another table.',
  },
  {
    id: 'p2',
    passageId: 'p2',
    materialId: 'm1',
    documentName: 'database-notes.md',
    pageNumber: 2,
    heading: 'Indexes',
    text: 'An index speeds up lookups on a column, but it also makes every insert slower. A transaction groups several statements into one unit of work.',
  },
];

test('a broad Bangla request over English notes counts as a digest request', () => {
  assert.equal(isDigestRequest('database-notes.md থেকে মূল ধারণাগুলো ব্যাখ্যা করো'), true);
  assert.equal(isDigestRequest('Summarise this document'), true);
  assert.equal(isDigestRequest('explain my notes in short'), true);
});

test('a question about one fact is not a digest request', () => {
  assert.equal(isDigestRequest('What is a primary key?'), false);
  assert.equal(isDigestRequest('মাইটোকন্ড্রিয়া কী?'), false);
  // A summary verb about something that is not the learner's material must keep
  // its honest refusal instead of quoting unrelated notes.
  assert.equal(isDigestRequest('Summarise the plot of the film Inception.'), false);
  assert.equal(isDigestRequest('Explain the Krebs cycle and its role in oxidative phosphorylation.'), false);
});

test('the digest quotes real sentences and cites each source', () => {
  const digest = buildMaterialDigest({ passages, language: 'bn', length: 'standard', reason: 'too_many_unknown_terms' });
  assert.ok(digest, 'a digest is built when there are sentences to quote');
  assert.ok(digest.passages.length > 0);

  const bullets = digest.markdown.split('\n').filter((line) => line.startsWith('- '));
  assert.ok(bullets.length > 0, 'the digest quotes at least one sentence');

  const quoted = passages.flatMap((p) => p.text.split('. '));
  for (const bullet of bullets) {
    const match = bullet.match(/\[(S\d+)\]$/);
    assert.ok(match, `every quoted line carries a citation: ${bullet}`);
    assert.ok(digest.passages.some((p) => p.id === match[1]), `citation ${match[1]} maps to a passage`);
    const sentence = bullet.replace(/^- /, '').replace(/\s*\[S\d+\]$/, '');
    assert.ok(
      quoted.some((q) => q.includes(sentence.slice(0, 30))),
      `the quoted line comes from the material: ${sentence.slice(0, 40)}`,
    );
  }
});

test('the digest says why a different-language question was quoted instead', () => {
  const digest = buildMaterialDigest({ passages, language: 'bn', reason: 'too_many_unknown_terms' });
  assert.match(digest.markdown, /ভিন্ন ভাষায়/);
  assert.match(digest.markdown, /database-notes\.md/);
});

test('a digest is never built without quotable sentences', () => {
  assert.equal(buildMaterialDigest({ passages: [{ id: 'x', text: '' }] }), null);
  assert.equal(buildMaterialDigest({ passages: [] }), null);
});
