/**
 * Bangla spelling restoration.
 *
 * The teacher keeps the student's own spelling of a technical term. These
 * tests pin the narrow rule: one substituted character in the stem, an optional
 * short case ending, and nothing else - no reordering, no guessing when two
 * material words fit, no English and no short words.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreMaterialSpelling } from '../src/ai/spelling.js';

const PASSAGES = [
  {
    heading: 'সালোকসংশ্লেষণ',
    text: 'সালোকসংশ্লেষণ হলো সেই প্রক্রিয়া যাতে সবুজ উদ্ভিদ আলো থেকে শক্তি তৈরি করে।',
  },
];

test('a drifted Bangla term is restored to the spelling in the material', () => {
  const answer = 'এখানে সালোমসংশ্লেষণ ঘটে।';
  const fixed = restoreMaterialSpelling(answer, PASSAGES);
  assert.match(fixed, /সালোকসংশ্লেষণ/);
  assert.doesNotMatch(fixed, /সালোমসংশ্লেষণ/);
});

test('a case ending stays attached to the restored stem', () => {
  const fixed = restoreMaterialSpelling('সালোমসংশ্লেষণকে বুঝতে হবে।', PASSAGES);
  assert.match(fixed, /সালোকসংশ্লেষণকে/);
  assert.doesNotMatch(fixed, /সালোমসংশ্লেষণ/);
});

test('a word already spelled as the material spells it is left alone', () => {
  const answer = 'সালোকসংশ্লেষণ ঘটে।';
  assert.equal(restoreMaterialSpelling(answer, PASSAGES), answer);
});

test('no material vocabulary means no change at all', () => {
  const answer = 'সালোমসংশ্লেষণ ঘটে।';
  assert.equal(restoreMaterialSpelling(answer, []), answer);
  assert.equal(restoreMaterialSpelling(answer, null), answer);
  assert.equal(restoreMaterialSpelling('', PASSAGES), '');
});

test('two equally close material words are never guessed between', () => {
  const ambiguous = [
    { text: 'কখগঘচছজঝ এবং কখগঘচছজট দুটি আলাদা শব্দ।' },
  ];
  const answer = 'কখগঘচছজঞ শব্দটি।';
  assert.equal(restoreMaterialSpelling(answer, ambiguous), answer);
});

test('English and short words are not touched', () => {
  const passages = [{ text: 'Photosynthesis সালোকসংশ্লেষণ' }];
  const answer = 'Photosynthesys and সালোক are words.';
  assert.equal(restoreMaterialSpelling(answer, passages), answer);
});

test('a term that differs by more than one character is not rewritten', () => {
  const answer = 'সালোকসংশ্লেষণনন ঘটে।';
  assert.equal(restoreMaterialSpelling(answer, PASSAGES), answer);
});
