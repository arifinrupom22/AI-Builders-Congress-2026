/**
 * General-knowledge mode with no AI provider.
 *
 * The answer must say that no model is configured. Reporting a busy or
 * rate-limited service would be false: nothing was asked.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createHarness } from './helpers/harness.js';

test('general mode without an AI provider says so instead of claiming a rate limit', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const res = await h.api.post('/api/chat', {
    question: 'What is photosynthesis?',
    scope: 'general',
    mode: 'simple',
    length: 'standard',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.scope, 'general');
  assert.equal(res.body.citations.length, 0, 'a general answer must not cite a document');
  assert.equal(res.body.kind, 'no_provider');
  assert.match(res.body.answer, /no AI provider|No AI model/i);
  assert.doesNotMatch(res.body.answer, /busy|rate limit/i);
});
