/**
 * Retrieval benchmark: index build, BM25 search, hybrid search, memory.
 *
 * Vectors are deterministic local fakes, so the benchmark measures the ranking
 * and index cost, not Gemini latency. A short live-embedding sample is reported
 * separately when a key is configured. Run: node --expose-gc scripts/bench-retrieval.mjs
 */
import config from '../server/src/config.js';
import { createEmbedder } from '../server/src/ai/embeddings.js';
import { createCore } from '../server/test/helpers/harness.js';
import { ingestMaterial } from '../server/src/documents/ingest.js';
import { createRetrievalService } from '../server/src/retrieval/service.js';

const DOCS = 40;
const PARAGRAPHS = 30;
const DIMENSIONS = 768;

function fakeVector(text) {
  // Deterministic pseudo-vector: same text, same numbers. Enough to measure the
  // cost of a 768-dimension comparison, not a claim about embedding quality.
  let seed = 2166136261;
  for (let i = 0; i < text.length; i += 1) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619);
  const vector = new Array(DIMENSIONS);
  for (let i = 0; i < DIMENSIONS; i += 1) {
    seed = Math.imul(seed ^ (seed >>> 13), 1274126177);
    vector[i] = ((seed >>> 0) % 2000) / 1000 - 1;
  }
  return vector;
}

const fakeEmbedder = {
  enabled: true,
  model: 'bench-fake',
  dimensions: DIMENSIONS,
  calls: 0,
  async embedDocuments(texts) {
    this.calls += 1;
    return texts.map(fakeVector);
  },
  async embedQuery(text) {
    this.calls += 1;
    return fakeVector(text);
  },
};

const logger = { warn: () => {}, info: () => {}, debug: () => {} };
const core = await createCore();
const hybrid = createRetrievalService({ store: core.store, config: core.config, logger, embedder: fakeEmbedder });
const bm25 = createRetrievalService({ store: core.store, config: core.config, logger, embedder: null });

function textFor(doc, paragraph) {
  return [
    `Topic ${doc} paragraph ${paragraph} covers subject ${doc % 7} and concept ${paragraph}.`,
    `The measured value for item ${doc}-${paragraph} is ${doc * paragraph} units, recorded during the trial.`,
    `Analysts compare precision, recall and ranking quality for group ${doc} before deciding.`,
  ].join(' ');
}

console.log('building corpus:', DOCS, 'documents x', PARAGRAPHS, 'paragraphs');
const ingestStarted = Date.now();
for (let doc = 0; doc < DOCS; doc += 1) {
  const body = Array.from({ length: PARAGRAPHS }, (_, p) => textFor(doc, p)).join('\n\n');
  const result = await ingestMaterial({
    store: core.store,
    retrieval: hybrid,
    config: core.config,
    logger,
    learnerId: 'bench',
    buffer: Buffer.from(body, 'utf8'),
    filename: `bench-${doc}.txt`,
    mimeType: 'text/plain',
    embedder: fakeEmbedder,
  });
  if (!result.ok) throw new Error(`ingest failed for ${doc}`);
}
const ingestMs = Date.now() - ingestStarted;
const stats = await hybrid.stats('bench');
console.log('ingest ms:', ingestMs, '| passages:', stats.indexedPassages, '| embedded:', stats.embeddedPassages);

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

async function measure(service, label, query) {
  await service.invalidate('bench');
  const buildStart = process.hrtime.bigint();
  await service.search({ learnerId: 'bench', query });
  const firstMs = Number(process.hrtime.bigint() - buildStart) / 1e6;

  const times = [];
  for (let i = 0; i < 30; i += 1) {
    const started = process.hrtime.bigint();
    await service.search({ learnerId: 'bench', query });
    times.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  console.log(
    `${label}: build+first ${firstMs.toFixed(1)} ms | p50 ${percentile(times, 50).toFixed(2)} ms | p95 ${percentile(times, 95).toFixed(2)} ms`,
  );
}

await hybrid.invalidate('bench');
if (global.gc) global.gc();
const heapBefore = process.memoryUsage().heapUsed;
await hybrid.search({ learnerId: 'bench', query: 'precision recall ranking group 7' });
if (global.gc) global.gc();
const heapAfter = process.memoryUsage().heapUsed;
console.log(`heap delta after index: ${((heapAfter - heapBefore) / 1024 / 1024).toFixed(1)} MB`);

await measure(bm25, 'BM25 ', 'precision recall ranking group 7');
await measure(hybrid, 'hybrid', 'precision recall ranking group 7');

const live = createEmbedder({ config, logger: { warn: () => {} } });
if (live.enabled) {
  const samples = [];
  for (let i = 0; i < 3; i += 1) {
    const started = process.hrtime.bigint();
    await live.embedQuery(`live latency sample ${i} precision recall`);
    samples.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  console.log(`live Gemini query embedding: median ${percentile(samples, 50).toFixed(0)} ms (${samples.map((s) => s.toFixed(0)).join(', ')} ms)`);
} else {
  console.log('live Gemini query embedding: not configured');
}

await core.close();
