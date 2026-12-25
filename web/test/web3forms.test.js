/**
 * Settings feedback email through Web3Forms.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WEB3FORMS_ENDPOINT,
  buildFeedbackMessage,
  sendFeedbackToWeb3Forms,
} from '../src/lib/web3forms.js';

const ROW = {
  id: 'fb1',
  createdAt: '2026-12-17T10:00:00.000Z',
  learnerId: 'learner-1',
  role: 'CSE 2nd year',
  device: 'laptop / Chrome',
  uploadWorked: 'yes',
  groundedAnswer: 'partly',
  topComplaint: 'Citation opened the wrong page once.',
  timeToFirstAnswerSec: 12,
  wouldUseAgain: 'maybe',
};

test('feedback message includes the reporter and every answered field', () => {
  const text = buildFeedbackMessage({
    row: ROW,
    reporter: { name: 'Test User', email: 'test@example.com' },
  });
  assert.match(text, /User name: Test User/);
  assert.match(text, /User Gmail: test@example\.com/);
  assert.match(text, /Feedback id: fb1/);
  assert.match(text, /Upload worked: Yes/);
  assert.match(text, /Grounded answer correct: Partly/);
  assert.match(text, /Top complaint: Citation opened the wrong page once\./);
  assert.match(text, /Would use again \/ pay: Maybe/);
});

test('missing access key reports not configured and makes no request', async () => {
  let called = false;
  const result = await sendFeedbackToWeb3Forms({
    accessKey: '',
    row: ROW,
    reporter: { name: 'Test User', email: 'test@example.com' },
    fetchImpl: async () => {
      called = true;
      return { ok: true, json: async () => ({ success: true }) };
    },
  });
  assert.equal(called, false);
  assert.deepEqual(result, { sent: false, configured: false, reason: 'not_configured' });
});

test('successful Web3Forms response posts the expected browser payload', async () => {
  let request = null;
  const result = await sendFeedbackToWeb3Forms({
    accessKey: 'public-key',
    row: ROW,
    reporter: { name: 'Test User', email: 'test@example.com' },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    },
  });
  assert.deepEqual(result, { sent: true, configured: true });
  assert.equal(request.url, WEB3FORMS_ENDPOINT);
  assert.equal(request.options.method, 'POST');
  const body = JSON.parse(request.options.body);
  assert.equal(body.access_key, 'public-key');
  assert.equal(body.email, 'test@example.com');
  assert.equal(body.from_name, 'LearnSphere AI');
  assert.match(body.subject, /LearnSphere feedback from Test User \(test@example\.com\)/);
  assert.match(body.message, /Top complaint: Citation opened the wrong page once\./);
  assert.equal('botcheck' in body, false);
});

test('Web3Forms failure and network error are reported without throwing', async () => {
  const rejected = await sendFeedbackToWeb3Forms({
    accessKey: 'public-key',
    row: ROW,
    reporter: { name: 'Test User', email: 'test@example.com' },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ success: false, message: 'Invalid key' }) }),
  });
  assert.equal(rejected.sent, false);
  assert.equal(rejected.configured, true);
  assert.equal(rejected.reason, 'send_failed');
  assert.equal(rejected.message, 'Invalid key');

  const offline = await sendFeedbackToWeb3Forms({
    accessKey: 'public-key',
    row: ROW,
    reporter: { name: 'Test User', email: 'test@example.com' },
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(offline.sent, false);
  assert.equal(offline.configured, true);
  assert.equal(offline.reason, 'send_failed');
});
