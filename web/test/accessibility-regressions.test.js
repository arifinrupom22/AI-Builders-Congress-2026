/**
 * Regression checks for keyboard and screen-reader fixes:
 * - both skip links move focus to the main landmark without changing the route;
 * - the hidden chat file input has an accessible name.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

test('app shell skip link focuses the content landmark and the landmark is focusable', () => {
  const source = read('components/AppShell.jsx');
  assert.match(source, /<main[^>]*id="content"[^>]*tabIndex=\{-1\}/);
  assert.match(source, /skip-link[\s\S]{0,500}preventDefault\(\)/);
  assert.match(source, /getElementById\('content'\)/);
});

test('public chrome skip link targets the public main landmark', () => {
  const source = read('components/PublicChrome.jsx');
  assert.match(source, /<main[^>]*id="public-main"[^>]*tabIndex=\{-1\}/);
  assert.match(source, /skip-link[\s\S]{0,500}preventDefault\(\)/);
  assert.match(source, /getElementById\('public-main'\)/);
});

test('hidden chat file input keeps an accessible label', () => {
  const source = read('pages/chat.jsx');
  assert.match(source, /aria-label=\{bn \? 'ছবি বা নথি বাছুন' : 'Choose an image or document'\}/);
});
