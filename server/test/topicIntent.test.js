/**
 * Topic cleaning must keep the words that identify what the student asks about.
 *
 * A bare number is sometimes a count ("5 ta question dao") and sometimes part of
 * the subject ("loop 12", "chapter 3"). Dropping every number searched the whole
 * document and missed the page holding the answer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTopic, detectTopicIntent } from '../src/ai/topicIntent.js';

test('cleanTopic keeps a number that belongs to the subject', () => {
  assert.match(cleanTopic('What is the settling time of loop 12?'), /\bloop 12\b/);
  assert.match(cleanTopic('chapter 3 er summary dao'), /\b3\b/);
  assert.match(cleanTopic('problem 7 explain koro'), /\b7\b/);
});

test('cleanTopic still removes a count before a counter word', () => {
  assert.equal(cleanTopic('5 ta question dao'), '');
  assert.equal(cleanTopic('give me 3 questions about normalization'), 'normalization');
});

test('detectTopicIntent keeps the loop number in the topic it returns', () => {
  const intent = detectTopicIntent('loop 12 er settling time koto?');
  assert.match(intent.topic, /12/);
});
