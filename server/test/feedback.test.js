/**
 * Pilot feedback: learner-scoped storage, validation, export and deletion.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

test('pilot feedback is validated, learner-scoped, exported and deleted with the learner', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const saved = await h.api.post('/api/feedback', {
    role: 'CSE 2nd year',
    device: 'laptop / Chrome',
    uploadWorked: 'yes',
    groundedAnswer: 'partly',
    citationOpened: 'no',
    banglaWorked: 'yes',
    refusalHonest: 'yes',
    quizPersisted: 'yes',
    mobileUsable: 'not_tested',
    timeToFirstAnswerSec: 12,
    wouldUseAgain: 'maybe',
    topComplaint: 'Citation opened the wrong page once.',
  });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.ok(saved.body.feedback?.id);

  const invalid = await h.api.post('/api/feedback', { uploadWorked: 'sometimes' });
  assert.equal(invalid.status, 400);

  const stored = await h.store.listFeedback();
  assert.equal(stored.length, 1);
  assert.equal(stored[0].learnerId, 'test-learner');
  assert.equal(stored[0].groundedAnswer, 'partly');
  assert.equal(stored[0].topComplaint, 'Citation opened the wrong page once.');

  // Another learner's export does not include this feedback.
  const other = await h.store.collectLearnerData('other-learner');
  assert.deepEqual(other.feedback, []);

  const exported = await h.store.collectLearnerData('test-learner');
  assert.equal(exported.feedback.length, 1);

  const removed = await h.store.deleteLearnerData('test-learner');
  assert.equal(removed.feedback, 1);
  assert.equal((await h.store.listFeedback()).length, 0);
});
