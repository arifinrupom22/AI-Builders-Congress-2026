/**
 * Hybrid retrieval tests (BM25 + optional vectors).
 *
 * The embedder is a deterministic fake, not a network client: these tests prove
 * the wiring, the gate, the isolation and the fallback. Real Gemini embedding
 * quality needs live API calls and is reported separately, not claimed here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from './helpers/harness.js';
import { ingestMaterial } from '../src/documents/ingest.js';
import { cosineSimilarity, createEmbedder } from '../src/ai/embeddings.js';
import { createRetrievalService } from '../src/retrieval/service.js';
import { createSupabaseBlobs } from '../src/storage/supabase.js';
import config from '../src/config.js';

const BIOLOGY = `Chlorophyll absorbs light in the blue and red regions of the spectrum.

Photosynthesis converts light energy into glucose inside chloroplasts.`;

// Split across two documents so one question cannot cover either passage fully.
const BIOLOGY_PIGMENT = 'Chlorophyll absorbs light in the blue and red regions of the spectrum of visible light.';
const BIOLOGY_ENERGY = 'Photosynthesis converts light energy into glucose inside the chloroplasts of a plant cell.';

const DATABASES = `A relational database stores rows in tables and uses transactions.

Normalisation removes redundant columns from a table.`;

/** A tiny bag-of-words "embedding": one dimension per subject. */
function makeFakeEmbedder() {
  const calls = { documents: 0, query: 0 };
  const vectorFor = (text) => {
    const value = String(text).toLowerCase();
    const count = (re) => (value.match(re) ?? []).length;
    return [
      count(/chlorophyll|photosynth|plant|leaf|leaves|light|glucose|sun/g),
      count(/database|table|transaction|normalis|normaliz|sql|index/g),
      count(/neural|gradient|model|training/g),
      0.1,
    ];
  };
  return {
    enabled: true,
    model: 'fake-embedding',
    dimensions: 4,
    calls,
    async embedDocuments(texts) {
      calls.documents += texts.length;
      return texts.map(vectorFor);
    },
    async embedQuery(text) {
      calls.query += 1;
      return vectorFor(text);
    },
  };
}

async function seed(core, learnerId, name, text) {
  const result = await ingestMaterial({
    store: core.store,
    retrieval: core.retrieval,
    config: core.config,
    logger: core.logger,
    learnerId,
    buffer: Buffer.from(text, 'utf8'),
    filename: name,
    mimeType: 'text/plain',
    embedder: core.embedder,
  });
  assert.equal(result.ok, true, `ingest failed: ${JSON.stringify(result.error)}`);
  return result;
}

test('cosineSimilarity: identical vectors are 1, unrelated are about 0, bad input is 0', () => {
  assert.equal(cosineSimilarity([1, 2, 3], [1, 2, 3]), 1);
  assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-9);
  assert.equal(cosineSimilarity([1, 2], [1, 2, 3]), 0);
  assert.equal(cosineSimilarity(null, [1]), 0);
});

test('ingest stores one vector per passage and does not call the provider again on search', async (t) => {
  const embedder = makeFakeEmbedder();
  const core = await createCore({ embedder });
  t.after(() => core.close());

  const seeded = await seed(core, 'student-a', 'biology.txt', BIOLOGY);
  assert.ok(seeded.passages.length > 0);
  const stored = await core.store.readPassages(seeded.material.id);
  assert.equal(stored.every((p) => Array.isArray(p.embedding) && p.embedding.length === 4), true);

  const afterIngest = embedder.calls.documents;
  await core.retrieval.search({ learnerId: 'student-a', query: 'what does chlorophyll absorb' });
  await core.retrieval.search({ learnerId: 'student-a', query: 'what does chlorophyll absorb' });
  assert.equal(embedder.calls.documents, afterIngest, 'passage vectors are cached, not recomputed');
  assert.equal(embedder.calls.query, 1, 'the identical question is embedded once');
});

test('hybrid: a close paraphrase is found when BM25 coverage is below the gate', async (t) => {
  // The baseline core has no embedder at all, so it shows exactly what BM25
  // accepts on its own at this high gate.
  const plain = await createCore({ env: { retrieval: { minScore: 0.95 } } });
  t.after(() => plain.close());
  await seed(plain, 'student-a', 'pigment.txt', BIOLOGY_PIGMENT);
  await seed(plain, 'student-a', 'energy.txt', BIOLOGY_ENERGY);
  await seed(plain, 'student-a', 'databases.txt', DATABASES);

  const query = 'how does chlorophyll produce glucose';
  const bm25Only = await plain.retrieval.search({ learnerId: 'student-a', query });
  assert.equal(bm25Only.retrievalMode, 'bm25');
  assert.equal(bm25Only.results.length, 0, `BM25 should refuse at 0.95, got ${JSON.stringify(bm25Only.results)}`);

  const embedder = makeFakeEmbedder();
  const core = await createCore({ embedder, env: { retrieval: { minScore: 0.95 } } });
  t.after(() => core.close());
  await seed(core, 'student-a', 'pigment.txt', BIOLOGY_PIGMENT);
  await seed(core, 'student-a', 'energy.txt', BIOLOGY_ENERGY);
  await seed(core, 'student-a', 'databases.txt', DATABASES);

  const hybrid = await core.retrieval.search({ learnerId: 'student-a', query });
  assert.equal(hybrid.retrievalMode, 'hybrid');
  assert.ok(hybrid.results.length > 0, 'the vector signal should supply the passage');
  const semantic = hybrid.results.find((r) => r.match === 'semantic');
  assert.ok(semantic, 'a vector-only hit is labelled semantic');
  assert.match(semantic.text, /Chlorophyll|Photosynthesis/);
  // The citation fields are unchanged: document, page and passage id still point
  // at the real place the text came from.
  assert.equal(semantic.pageNumber, 1);
  assert.match(semantic.passageId, /p1-/);
});

test('hybrid: keyword evidence still ranks first and every hit keeps its source', async (t) => {
  const embedder = makeFakeEmbedder();
  const core = await createCore({ embedder });
  t.after(() => core.close());

  await seed(core, 'student-a', 'biology.txt', BIOLOGY);
  await seed(core, 'student-a', 'databases.txt', DATABASES);

  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'what is a database transaction' });
  assert.equal(search.retrievalMode, 'hybrid');
  const top = search.results[0];
  assert.equal(top.documentName, 'databases.txt');
  assert.ok(top.match === 'keyword' || top.match === 'both');
  assert.ok(top.score >= core.config.retrieval.minScore);
});

test('hybrid: a provider failure falls back to BM25 with the same honest gate', async (t) => {
  const embedder = {
    ...makeFakeEmbedder(),
    async embedQuery() {
      return null; // quota exhausted / network down
    },
  };
  const core = await createCore({ embedder });
  t.after(() => core.close());

  await seed(core, 'student-a', 'biology.txt', BIOLOGY);
  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'what does chlorophyll absorb' });
  assert.equal(search.retrievalMode, 'bm25');
  assert.equal(search.semantic.used, false);
  assert.ok(search.results.length > 0, 'BM25 still answers');
});

test('hybrid: an embedder that cannot store vectors leaves a working keyword document', async (t) => {
  const embedder = {
    ...makeFakeEmbedder(),
    async embedDocuments() {
      return null;
    },
  };
  const core = await createCore({ embedder });
  t.after(() => core.close());

  const seeded = await seed(core, 'student-a', 'biology.txt', BIOLOGY);
  const stored = await core.store.readPassages(seeded.material.id);
  assert.equal(stored.every((p) => p.embedding === undefined), true);
  const search = await core.retrieval.search({ learnerId: 'student-a', query: 'what does chlorophyll absorb' });
  assert.ok(search.results.length > 0, 'the upload still works and BM25 still finds it');
});

test('hybrid: a vector never crosses the learner boundary', async (t) => {
  const embedder = makeFakeEmbedder();
  const core = await createCore({ embedder });
  t.after(() => core.close());

  await seed(core, 'student-a', 'a.txt', 'The alpha protocol uses a rotating salt.');
  await seed(core, 'student-b', 'b.txt', 'Photosynthesis converts light into glucose inside chloroplasts.');

  // Student A asks a question whose vector is close to B's document. B's text
  // must never appear: the index holds only A's passages.
  const search = await core.retrieval.search({
    learnerId: 'student-a',
    query: 'photosynthesis light glucose chloroplasts',
  });
  assert.ok(!JSON.stringify(search).includes('b.txt'));
  for (const result of search.results) assert.equal(result.documentName, 'a.txt');
});

test('backfill: vectors are added without changing text or positions, and only once', async (t) => {
  const plain = await createCore();
  t.after(() => plain.close());
  const seeded = await seed(plain, 'student-a', 'biology.txt', BIOLOGY);
  const before = await plain.store.readPassages(seeded.material.id);
  assert.ok(before.every((p) => p.embedding === undefined));

  const embedder = makeFakeEmbedder();
  const hybrid = createRetrievalService({
    store: plain.store,
    config: plain.config,
    logger: plain.logger,
    embedder,
  });

  const search = await hybrid.search({ learnerId: 'student-a', query: 'what does chlorophyll absorb' });
  assert.equal(search.retrievalMode, 'hybrid');
  const callsAfterFirst = embedder.calls.documents;
  assert.equal(callsAfterFirst, before.length, 'each passage is embedded exactly once');

  const after = await plain.store.readPassages(seeded.material.id);
  assert.equal(after.length, before.length);
  after.forEach((passage, index) => {
    assert.equal(passage.text, before[index].text, 'text must not change');
    assert.equal(passage.id, before[index].id);
    assert.equal(passage.pageNumber, before[index].pageNumber);
    assert.ok(Array.isArray(passage.embedding) && passage.embedding.length === 4);
  });

  // A rebuild must read the stored vectors, not pay for them again.
  await hybrid.invalidate('student-a');
  await hybrid.search({ learnerId: 'student-a', query: 'what does chlorophyll absorb' });
  assert.equal(embedder.calls.documents, callsAfterFirst, 'no duplicate embedding after a rebuild');
  const again = await plain.store.readPassages(seeded.material.id);
  assert.equal(again.every((p) => Array.isArray(p.embedding)), true);
});

test('concurrency: parallel first searches run one build and one backfill', async (t) => {
  const plain = await createCore();
  t.after(() => plain.close());
  await seed(plain, 'student-a', 'biology.txt', BIOLOGY);
  await seed(plain, 'student-a', 'databases.txt', DATABASES);

  const base = makeFakeEmbedder();
  const slow = {
    ...base,
    calls: base.calls,
    async embedDocuments(texts) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return base.embedDocuments(texts);
    },
  };
  const hybrid = createRetrievalService({
    store: plain.store,
    config: plain.config,
    logger: plain.logger,
    embedder: slow,
  });

  let total = 0;
  for (const material of await plain.store.listMaterials('student-a')) {
    total += (await plain.store.readPassages(material.id)).length;
  }

  await Promise.all([
    hybrid.search({ learnerId: 'student-a', query: 'chlorophyll light' }),
    hybrid.search({ learnerId: 'student-a', query: 'database transaction' }),
    hybrid.search({ learnerId: 'student-a', query: 'normalisation tables' }),
  ]);
  assert.equal(slow.calls.documents, total, 'three parallel searches must not embed the corpus three times');
});

test('supabase: a vector backfill upserts rows and never deletes the passage set', async () => {
  const calls = { upserts: [], deletes: [] };
  const client = {
    async upsertRows(_table, rows) {
      calls.upserts.push(...rows);
    },
    async deleteRows() {
      calls.deletes.push(1);
    },
  };
  const blobs = createSupabaseBlobs({ client });
  await blobs.savePassageVectors('m1', [
    { position: 0, passage: { id: 'm1-p1-0', text: 'kept text', embedding: [1, 2, 3] } },
  ]);
  assert.equal(calls.deletes.length, 0, 'backfill must not delete passages');
  assert.equal(calls.upserts.length, 1);
  assert.equal(calls.upserts[0].data.text, 'kept text');
  assert.deepEqual(calls.upserts[0].data.embedding, [1, 2, 3]);
});

test('hybrid: a Banglish question is resolved by keyword and vector evidence, an unrelated one is not', async (t) => {
  const embedder = makeFakeEmbedder();
  const core = await createCore({ embedder });
  t.after(() => core.close());
  await seed(core, 'student-a', 'biology.txt', BIOLOGY);

  // Banglish particles are filtered from the vocabulary check, leaving the
  // known biology term. The exact biology keyword ranks alongside the semantic
  // score, while the romanised particles do not count as unknown concepts.
  const banglish = await core.retrieval.search({ learnerId: 'student-a', query: 'chlorophyll er kaj ki' });
  assert.equal(banglish.vocabularyOk, true, 'known topic plus filtered Banglish particles is valid vocabulary');
  assert.equal(banglish.retrievalMode, 'hybrid');
  assert.ok(banglish.results.length > 0, 'the hybrid score clears the relevance gate');
  assert.equal(banglish.results[0].match, 'both');

  // A question outside the material stays below the similarity gate.
  const unknown = await core.retrieval.search({
    learnerId: 'student-a',
    query: 'what is kubernetes ingress with mutual tls',
  });
  assert.equal(unknown.results.length, 0);
  assert.equal(unknown.reason, 'too_many_unknown_terms');
});

test('embedder: a 429 is retried once, a 401 is not retried, a timeout gives up cleanly', async () => {
  const settings = {
    embeddings: { enabled: true, apiKey: 'test-key', model: 'test-model', baseUrl: 'https://example.test', dimensions: 4, minSimilarity: 0.65 },
  };
  const makeResponse = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
    async text() {
      return '';
    },
  });

  let calls = 0;
  const quota = createEmbedder({
    config: settings,
    logger: { warn: () => {} },
    fetchImpl: async () => {
      calls += 1;
      return makeResponse(429, {});
    },
  });
  assert.equal(await quota.embedQuery('hello'), null);
  assert.equal(calls, 2, 'a quota answer is retried once, not forever');

  calls = 0;
  const denied = createEmbedder({
    config: settings,
    logger: { warn: () => {} },
    fetchImpl: async () => {
      calls += 1;
      return makeResponse(401, {});
    },
  });
  assert.equal(await denied.embedQuery('hello'), null);
  assert.equal(calls, 1, 'a bad key must not waste retries');

  calls = 0;
  const timingOut = createEmbedder({
    config: settings,
    logger: { warn: () => {} },
    fetchImpl: async () => {
      calls += 1;
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    },
  });
  assert.equal(await timingOut.embedQuery('hello'), null);
  assert.equal(calls, 1, 'a timeout is not retried in a request path');
});

test('the public config reports semantic status without any key', () => {
  const publicConfig = JSON.stringify(config.publicConfig());
  assert.equal(typeof config.publicConfig().retrieval.semantic, 'boolean');
  if (config.embeddings.apiKey) {
    assert.ok(!publicConfig.includes(config.embeddings.apiKey), 'the embedding key must never be public');
  }
});
