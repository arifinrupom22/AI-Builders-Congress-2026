import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldOfferImage } from '../src/lib/imageRelevance.js';

test('a grounded answer offers an optional image button', () => {
  assert.equal(shouldOfferImage({ kind: 'grounded', question: 'What is an actuator?' }), true);
});

test('a general-knowledge answer offers it too', () => {
  assert.equal(shouldOfferImage({ kind: 'general', question: 'What is an actuator?' }), true);
});

test('greetings and other non-topic answers never offer an image button', () => {
  assert.equal(shouldOfferImage({ kind: 'chat', question: 'Hi' }), false);
  assert.equal(shouldOfferImage({ kind: 'no_materials', question: 'What is an actuator?' }), false);
  assert.equal(shouldOfferImage({ kind: 'insufficient_material', question: 'Explain the Krebs cycle' }), false);
  assert.equal(shouldOfferImage({ kind: 'practice', question: 'Give me 5 questions' }), false);
  assert.equal(shouldOfferImage({ kind: 'clarification', question: 'acurator ki?' }), false);
  assert.equal(shouldOfferImage({ kind: 'ai_unavailable', question: 'What is an actuator?' }), false);
});

test('an empty question offers no image', () => {
  assert.equal(shouldOfferImage({ kind: 'grounded', question: '' }), false);
  assert.equal(shouldOfferImage({}), false);
});
