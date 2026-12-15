/**
 * Saved summaries.
 *
 * A generated summary is stored against the material it describes and the
 * learner who asked for it. Regenerating replaces the same record, two documents
 * keep two separate summaries, and another learner can never read or delete one.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createHarness } from './helpers/harness.js';

const BIOLOGY = [
  'Photosynthesis is the process by which green plants convert light energy into chemical energy stored in glucose.',
  '',
  'Chlorophyll is the green pigment that absorbs light most strongly in the blue and red parts of the spectrum.',
  '',
  'The Calvin cycle fixes carbon dioxide into glucose inside the chloroplast.',
].join('\n');

const DATABASES = [
  'A database transaction is a unit of work that must either complete entirely or leave no effect at all.',
  '',
  'The isolation level decides how concurrent transactions may overlap and which anomalies they can see.',
  '',
  'A write-ahead log records every change before it is applied to the data file on disk.',
].join('\n');

async function uploadText(h, name, text) {
  const res = await h.api.upload(name, Buffer.from(text, 'utf8'), { mimeType: 'text/plain' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.material;
}

test('a generated summary is saved against its material and can be reopened', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'biology.txt', BIOLOGY);

  const generated = await h.api.post('/api/summary', {
    materialIds: [biology.id],
    length: 'detailed',
    style: 'overview',
  });
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  assert.equal(generated.body.saved.length, 1);
  assert.equal(generated.body.saved[0].materialId, biology.id);

  const list = await h.api.get('/api/summary/saved');
  assert.equal(list.status, 200);
  assert.equal(list.body.summaries.length, 1);
  assert.equal(list.body.summaries[0].materialId, biology.id);
  assert.equal(list.body.summaries[0].materialName, 'biology.txt');
  assert.ok(list.body.summaries[0].citationCount > 0);

  const opened = await h.api.get(`/api/summary/saved/${list.body.summaries[0].id}`);
  assert.equal(opened.status, 200);
  assert.equal(opened.body.summary.materialId, biology.id);
  assert.match(opened.body.summary.summary, /photosynthesis|chlorophyll|calvin/i);
  assert.ok(Array.isArray(opened.body.summary.coverage), 'saved coverage keeps the generated array shape');
  assert.equal(opened.body.summary.coverage[0].processedPages[0], 1);
  assert.equal(opened.body.summary.learnerId, undefined, 'the owner id must not be sent to the browser');
  for (const citation of opened.body.summary.citations) {
    assert.equal(citation.materialId, biology.id);
  }
});

test('regenerating replaces the saved summary instead of adding another', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'biology.txt', BIOLOGY);

  const first = await h.api.post('/api/summary', { materialIds: [biology.id], length: 'brief' });
  assert.equal(first.status, 200);
  const firstId = first.body.saved[0].id;

  const second = await h.api.post('/api/summary', { materialIds: [biology.id], length: 'detailed' });
  assert.equal(second.status, 200);
  assert.equal(second.body.saved[0].id, firstId, 'the same record is updated in place');

  const list = await h.api.get('/api/summary/saved');
  assert.equal(list.body.summaries.length, 1);
  assert.equal(list.body.summaries[0].length, 'detailed');
});

test('two documents keep two separate saved summaries', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'biology.txt', BIOLOGY);
  const databases = await uploadText(h, 'databases.txt', DATABASES);

  const generated = await h.api.post('/api/summary', { style: 'overview', length: 'detailed' });
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  assert.equal(generated.body.saved.length, 2);

  const list = await h.api.get('/api/summary/saved');
  assert.equal(list.body.summaries.length, 2);

  const bioEntry = list.body.summaries.find((entry) => entry.materialId === biology.id);
  const dbEntry = list.body.summaries.find((entry) => entry.materialId === databases.id);
  assert.ok(bioEntry);
  assert.ok(dbEntry);

  const openedBio = await h.api.get(`/api/summary/saved/${bioEntry.id}`);
  assert.match(openedBio.body.summary.summary, /photosynthesis|chlorophyll|calvin/i);
  assert.doesNotMatch(openedBio.body.summary.summary, /transaction|isolation/i);

  const openedDb = await h.api.get(`/api/summary/saved/${dbEntry.id}`);
  assert.match(openedDb.body.summary.summary, /transaction|isolation|write-ahead/i);
  assert.doesNotMatch(openedDb.body.summary.summary, /photosynthesis|chlorophyll/i);

  // Deleting one leaves the other untouched.
  const removed = await h.api.del(`/api/summary/saved/${bioEntry.id}`);
  assert.equal(removed.status, 200);
  const after = await h.api.get('/api/summary/saved');
  assert.equal(after.body.summaries.length, 1);
  assert.equal(after.body.summaries[0].materialId, databases.id);
});

test('another learner cannot list, open or delete a saved summary', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'biology.txt', BIOLOGY);

  const generated = await h.api.post('/api/summary', { materialIds: [biology.id] });
  assert.equal(generated.status, 200);
  const savedId = generated.body.saved[0].id;

  const otherList = await h.api.get('/api/summary/saved', 'other-learner');
  assert.equal(otherList.status, 200);
  assert.equal(otherList.body.summaries.length, 0);

  const otherOpen = await h.api.get(`/api/summary/saved/${savedId}`, 'other-learner');
  assert.equal(otherOpen.status, 404);

  const otherDelete = await h.api.del(`/api/summary/saved/${savedId}`, 'other-learner');
  assert.equal(otherDelete.status, 404);

  const ownList = await h.api.get('/api/summary/saved');
  assert.equal(ownList.body.summaries.length, 1, 'the owner still has the summary');
});

test('the summary reports which pages were read', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const biology = await uploadText(h, 'biology.txt', BIOLOGY);

  const generated = await h.api.post('/api/summary', { materialIds: [biology.id] });
  assert.equal(generated.status, 200);
  assert.ok(Array.isArray(generated.body.coverage));
  assert.equal(generated.body.coverage.length, 1);
  const [entry] = generated.body.coverage;
  assert.equal(entry.materialId, biology.id);
  assert.equal(entry.documentName, 'biology.txt');
  assert.equal(entry.pageCount, 1);
  assert.deepEqual(entry.processedPages, [1]);
  assert.deepEqual(entry.missingPages, []);
  assert.equal(entry.complete, true);
});
