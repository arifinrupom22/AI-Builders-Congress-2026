/**
 * When a summary on screen still belongs to the current controls.
 *
 * The page hides a summary whose recorded request key differs from the current
 * controls, so a summary of document A can never sit under a tick against B.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { summaryRequestKey } from '../src/lib/summaryRequest.js';

const base = {
  materialIds: ['a', 'b'],
  length: 'brief',
  style: 'page',
  language: 'bn',
  focus: 'exam',
};

test('the same choices give the same key, whatever the document order', () => {
  assert.equal(summaryRequestKey(base), summaryRequestKey({ ...base, materialIds: ['b', 'a'] }));
});

test('changing the document makes the old key stale', () => {
  assert.notEqual(summaryRequestKey(base), summaryRequestKey({ ...base, materialIds: ['a'] }));
  assert.notEqual(summaryRequestKey(base), summaryRequestKey({ ...base, materialIds: [] }));
});

test('changing the style, length, language or focus makes it stale', () => {
  for (const change of [
    { style: 'exam' },
    { length: 'detailed' },
    { language: 'en' },
    { focus: '' },
  ]) {
    assert.notEqual(
      summaryRequestKey(base),
      summaryRequestKey({ ...base, ...change }),
      `a change to ${Object.keys(change)[0]} must be noticed`,
    );
  }
});

test('blank focus and an unset language are treated as one choice', () => {
  assert.equal(
    summaryRequestKey({ ...base, focus: '   ', language: null }),
    summaryRequestKey({ ...base, focus: '', language: 'auto' }),
  );
});
