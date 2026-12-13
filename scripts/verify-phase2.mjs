// Phase 2 verification: real PDFs, live Gemini embeddings, BM25 vs hybrid.
import fs from 'node:fs/promises';
import config from '../server/src/config.js';
import { createEmbedder } from '../server/src/ai/embeddings.js';
import { createCore } from '../server/test/helpers/harness.js';
import { ingestMaterial } from '../server/src/documents/ingest.js';
import { createRetrievalService } from '../server/src/retrieval/service.js';
import { cosineSimilarity } from '../server/src/ai/embeddings.js';
import { makePdf } from './lib/minimal-pdf.mjs';

const logger = { warn: () => {}, info: () => {}, debug: () => {} };
const embedder = createEmbedder({ config, logger });
if (!embedder.enabled) {
  console.log('embeddings are not configured, stopping');
  process.exit(0);
}

const core = await createCore();
const hybrid = createRetrievalService({ store: core.store, config: core.config, logger, embedder });
const bm25 = createRetrievalService({ store: core.store, config: core.config, logger, embedder: null });

async function upload(name, buffer, mimeType) {
  const result = await ingestMaterial({
    store: core.store,
    retrieval: hybrid,
    config: core.config,
    logger,
    learnerId: 'verify',
    buffer,
    filename: name,
    mimeType,
    embedder,
  });
  return result;
}

const en = await upload('information-retrieval-notes.pdf', await fs.readFile('samples/information-retrieval-notes.pdf'), 'application/pdf');
const bn = await upload('bangla-multipage.pdf', await fs.readFile('server/test/fixtures/bangla-multipage.pdf'), 'application/pdf');
const blank = await upload('no-text.pdf', makePdf(['']), 'application/pdf');

console.log('uploads:', JSON.stringify({
  en: { ok: en.ok, pages: en.material.pageCount, passages: en.passages.length, vectors: en.passages.filter((p) => p.embedding).length },
  bn: { ok: bn.ok, pages: bn.material.pageCount, passages: bn.passages.length, vectors: bn.passages.filter((p) => p.embedding).length },
  blank: { ok: blank.ok, status: blank.material.status, pages: blank.material.pageCount, passages: blank.passages.length, warnings: blank.material.warnings?.map((w) => w.code) },
}));

const queries = [
  ['EN keyword', 'What does precision measure?'],
  ['EN paraphrase', 'why is a word that appears in every document weak for ranking'],
  ['BN script', 'ক্লোরোফিল কী কাজ করে?'],
  ['BN detail', 'আলোক-নির্ভর প্রতিক্রিয়া কোথায় ঘটে?'],
  ['Banglish', 'chlorophyll er kaj ki'],
  ['Unrelated', 'how do I configure kubernetes ingress with mutual tls'],
];

for (const [label, query] of queries) {
  const h = await hybrid.search({ learnerId: 'verify', query });
  const b = await bm25.search({ learnerId: 'verify', query });
  const fmt = (r) =>
    r.results.length === 0
      ? `refused (${r.reason ?? 'no hit'})`
      : `${r.results[0].documentName} p${r.results[0].pageNumber} [${r.results[0].passageId}] match=${r.results[0].match} sim=${r.results[0].semantic} cov=${r.results[0].score}`;
  console.log(`\n[${label}] ${query}`);
  console.log('  hybrid:', fmt(h), '| mode', h.retrievalMode);
  console.log('  bm25  :', fmt(b));
}

// Isolation: learner B must not see learner A's passage or vector.
const other = await hybrid.search({ learnerId: 'other', query: 'ক্লোরোফিল কী কাজ করে?' });
console.log(`\nisolation: other learner sees ${other.results.length} results, materials=${other.hasMaterials}, ${JSON.stringify(other).includes('bangla-multipage') ? 'LEAK' : 'no leak'}`);

// Similarity is measured regardless of the vocabulary gate, so the Banglish
// question can be judged on its own numbers rather than on a decision.
const passages = await core.store.readPassages((await core.store.listMaterials('verify')).find((m) => m.name.startsWith('bangla')).id);
for (const q of ['chlorophyll er kaj ki', 'klorofil er kaj ki', 'how do I configure kubernetes ingress with mutual tls']) {
  const vector = await embedder.embedQuery(q);
  const best = passages
    .map((p) => ({ id: p.id, sim: Number(cosineSimilarity(vector, p.embedding).toFixed(3)) }))
    .sort((a, b) => b.sim - a.sim)[0];
  console.log(`similarity "${q}" -> ${best.id} ${best.sim}`);
}

await core.close();
