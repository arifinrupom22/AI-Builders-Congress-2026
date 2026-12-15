/**
 * Regression checks for the AI Teacher ask-page layout:
 * the empty welcome card must stay compact, the composer must not be pushed
 * far below it, and an open conversation must scroll inside a bounded card
 * while the composer stays in the visible page on desktop.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8');
const chatPage = readFileSync(new URL('../src/pages/chat.jsx', import.meta.url), 'utf8');

test('the welcome state is compact and does not stretch to the viewport', () => {
  const askPage = css.match(/\.page\.chat--ask\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(askPage, /grid-template-rows:\s*auto auto/);
  assert.doesNotMatch(askPage, /minmax\(250px,\s*1fr\)/);
  assert.doesNotMatch(askPage, /min-height:\s*max\(500px/);
  const welcomeBody = css.match(/\.chat__welcome \.ls-card__body\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(welcomeBody, /min-height:\s*0/);
});

test('an open conversation has a bounded, scrollable thread card and a conversation class', () => {
  assert.match(chatPage, /hasConversation \? ' chat--conversation' : ''/);
  assert.match(css, /\.page\.chat--ask\.chat--conversation\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\) auto/);
  assert.match(css, /\.chat--conversation \.chat__thread-card\s*\{[^}]*height:\s*100%/);
  assert.match(
    css,
    /\.chat__thread-card,\s*\.chat--conversation \.chat__thread-card\s*\{[^}]*max-height:\s*min\(52dvh,\s*460px\)/,
  );
});

test('starter prompts render only in the welcome card, not duplicated under the composer', () => {
  assert.equal((chatPage.match(/className="chat__starters"/g) ?? []).length, 1);
});
