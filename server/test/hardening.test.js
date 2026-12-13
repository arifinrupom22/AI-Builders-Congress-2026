/**
 * Phase 1 hardening tests.
 *
 * Three small guarantees, each driven over real HTTP or the real middleware:
 *   1. `/api/ready` reports 503 when the data store cannot answer, so a probe
 *      does not call a broken process healthy.
 *   2. HSTS is sent only for a connection that really was HTTPS.
 *   3. A file named `.pdf` that does not contain a PDF header is refused before
 *      it is stored, instead of being kept and reported as an extraction error.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

test('readiness: a working store answers 200 ready', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const res = await h.api.get('/api/ready');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ready');
  assert.equal(res.body.checks.store, true);
  assert.equal(res.body.checks.retrieval, true);
});

test('readiness: an unreachable store answers 503 not_ready', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  // The route holds a reference to the same store object, so replacing one
  // method is enough to simulate a database that stopped answering.
  h.store.listMaterials = async () => {
    throw new Error('connection refused');
  };

  const res = await h.api.get('/api/ready');
  assert.equal(res.status, 503);
  assert.equal(res.body.status, 'not_ready');
  assert.equal(res.body.checks.store, false);
  assert.match(res.body.reason, /connection refused/);
});

test('readiness: the probe stays public when accounts are required', async (t) => {
  const h = await createHarness({ env: { auth: { mode: 'required' } } });
  t.after(() => h.close());

  const res = await h.api.get('/api/ready');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ready');
});

test('HSTS is sent for an HTTPS connection and not for plain HTTP', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const secure = await h.api.fetch(`${h.api.baseUrl}/api/health`, {
    headers: { 'x-forwarded-proto': 'https' },
  });
  assert.equal(secure.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');

  const plain = await h.api.fetch(`${h.api.baseUrl}/api/health`);
  assert.equal(plain.headers.get('strict-transport-security'), null);
});

test('a file named .pdf without a PDF header is refused before it is stored', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const res = await h.api.upload('notes.pdf', Buffer.from('this is not a PDF', 'utf8'), {
    mimeType: 'application/pdf',
  });
  assert.equal(res.status, 415);
  assert.equal(res.body.error.code, 'unsupported_type');
  assert.match(res.body.error.message, /does not contain a PDF/);

  const list = await h.api.get('/api/materials');
  assert.equal(list.body.materials.length, 0, 'a mislabelled file must not enter the library');
});

test('a real PDF is still accepted', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const { makePdf } = await import('../../scripts/lib/minimal-pdf.mjs');
  const pdf = makePdf(['Photosynthesis converts light energy into chemical energy in glucose.']);
  const res = await h.api.upload('bio.pdf', pdf, { mimeType: 'application/pdf' });
  assert.equal(res.status, 201);
});
