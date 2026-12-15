# Retrieval evaluation — hybrid search (Gemini embeddings)

Date: 2026-12-12. Model: `gemini-embedding-001`, 768 dimensions. Threshold for a
vector-only match: **0.65**.

> **Update 2026-12-15:** The "no OCR exists" notes below describe the 2026-12-12 state only.
> OCR, table extraction and optional figure vision are now implemented (see
> `docs/DOCUMENT-INTELLIGENCE.md`). Current 49-question evaluation results are in
> `eval/results/latest.md`, `eval/results/live.md` and `docs/FINAL-AUDIT-2026-12-15.md`.

This report contains measured results only. Anything not run is listed under
"Not verified".

## 1. Threshold calibration (live API, synthetic corpus)

One live call per document and per query. No user material was sent.

| Query | viruses | photosynthesis | bangla | databases |
| --- | --- | --- | --- | --- |
| English paraphrase, virus | **0.763** | 0.570 | 0.523 | 0.505 |
| English paraphrase, photosynthesis | 0.545 | **0.737** | 0.715 | 0.478 |
| Bangla question, photosynthesis | 0.509 | 0.702 | **0.764** | 0.441 |
| Banglish question, photosynthesis | 0.544 | 0.732 | **0.772** | 0.463 |
| Unrelated (Kubernetes/TLS) | 0.479 | 0.466 | 0.432 | 0.482 |

Lowest relevant score 0.702; highest unrelated score 0.570. The threshold sits
in that gap.

## 2. Real PDF tests (live API)

Files: `samples/information-retrieval-notes.pdf` (English, 3 pages) and
`server/test/fixtures/bangla-multipage.pdf` (Bangla, 3 pages).

Uploads through the real ingest path with the live embedder:

| File | Pages | Passages | Vectors |
| --- | --- | --- | --- |
| information-retrieval-notes.pdf | 3 | 3 | 3 |
| bangla-multipage.pdf | 3 | 3 | 3 |
| no-text.pdf (blank page, no text layer) | 1 | 0 | 0 |

The blank PDF is stored as `status: empty` with warning `no_extractable_text`.
It is not indexed. This was written before OCR existed; scanned PDFs are now read with OCR
when it is enabled (a blank page with nothing to read still becomes `empty`).

Query results (top hit, with its citation page):

| Query | Hybrid | BM25 only |
| --- | --- | --- |
| EN keyword: "What does precision measure?" | p1, match `both`, sim 0.690 | p1 |
| EN paraphrase: "why is a word that appears in every document weak for ranking" | p2, match `both`, sim 0.718 | p2 |
| Bangla: "ক্লোরোফিল কী কাজ করে?" | p2, match `both`, sim 0.731 | p2 |
| Bangla: "আলোক-নির্ভর প্রতিক্রিয়া কোথায় ঘটে?" | p3, match `both`, sim 0.757 | p3 |
| Banglish: "chlorophyll er kaj ki" | **p2, match `semantic`, sim 0.739** | refused (`too_many_unknown_terms`) |
| Unrelated: Kubernetes/TLS | refused | refused |

Passage ids end in `-pN-0` and the returned page number matched that `N` in
every case.

The Banglish case matters: it shares no Latin word with the Bangla notes, so
BM25 cannot match it. The vector score is 0.739. A first version of the gate
required a known keyword, which blocked this case. The gate now relies on the
similarity threshold alone, and the unrelated question (similarity 0.438) stays
refused.

## 3. Fallback tests (automated)

| Case | Result |
| --- | --- |
| Query embedding returns null | `retrievalMode: "bm25"`, BM25 results unchanged |
| Passage embedding fails during upload | Upload succeeds, text saved, no vector, BM25 finds it |
| HTTP 429 (quota) | One retry, then `null`; no crash |
| HTTP 401 (bad key) | No retry; `null` |
| Timeout / AbortError | No retry; `null` |

## 4. Privacy and isolation

- Learner B searching the same Bangla question returns 0 results, `hasMaterials: false`, and the response contains no document name from learner A.
- A vector test with two learners confirmed no hit ever points at the other learner's file.
- Indexes are built from one learner's materials only; the vector path reads that same index.
- Automated tests: `hybrid: a vector never crosses the learner boundary`, plus the existing isolation suite.

## 5. Backfill safety

Lazy backfill (older documents that have no vector yet) was reviewed and fixed:

- It now writes only vectors (`store.savePassageVectors`). On Supabase it upserts the affected rows; it no longer deletes and re-inserts the passage set. A crash can no longer empty a document.
- The local file path re-reads the current passages and writes atomically (temp file + rename).
- Text, heading, page number and position are unchanged after a backfill (asserted).
- A per-learner in-flight guard means three parallel first searches run one build and one backfill, not three (asserted).
- A rebuild reads the stored vectors and does not embed the same passage again (asserted).
- A failed provider call blocks further backfill attempts for 5 minutes, so a dead quota does not slow every search.
- Cap: 400 passages per backfill. A larger library is left on BM25 until the cap allows a later pass.

## 6. Performance (400 passages, 40 documents)

Measured with `node --expose-gc scripts/bench-retrieval.mjs`. Vectors are local
fakes, so this measures index and ranking cost, not Gemini latency.

| Measure | BM25 | Hybrid |
| --- | --- | --- |
| Build + first search | 171 ms | 191 ms |
| Search p50 (warm) | 3.5 ms | 7.6 ms |
| Search p95 (warm) | 6.8 ms | 12.2 ms |

- Heap after building the index: 3.3 MB for 400 passages (about 8 KB per passage
  with a 768-dimension vector).
- Ingest of 400 passages with local fake vectors: about 1.3 s.
- Live Gemini query embedding: median about 0.5 s (samples 433–1006 ms). This is
  the main added latency for a new question wording; an identical wording is
  served from the query cache.

## 7. Settings page (opened in the browser)

A local instance (port 8899, local auth, JSON store) was opened at `/#/settings`.
The Retrieval card showed:

- `EMBEDDING MODEL` — `gemini-embedding-001`
- `SEARCH MODE` — `Hybrid (keywords + vectors)`
- The disclosure: "Hybrid mode sends passage and question text to Google Gemini
  embeddings to build vectors. It does not send files, your profile id or
  conversation history. Set EMBEDDINGS=off to run keyword-only BM25."

No browser console errors were recorded.

## 8. Limits of this evaluation

- **No scanned/image PDF was tested in this 2026-12-12 pass**, because OCR did not exist yet;
  OCR and scanned PDF tests were added later (`ocr.bangla.test.js`, `ocr-confidence.test.js`). Only a PDF
  with no text layer was tested, and it was correctly left out of the index.
- No table-heavy or diagram-heavy PDF was tested.
- The performance run used 400 synthetic passages in one process. A library
  beyond the 400-passage backfill cap was not exercised.
- Live Supabase passage backfill was unit-tested with a recording client, not
  run against the production database.
- Quota exhaustion was simulated at the HTTP layer, not by using up a real key.
- Bangla PDF coverage is one fixture (3 pages). It shows the path works; it is
  not a claim of broad Bangla PDF support.
- The similarity threshold is calibrated on a small sample. A different
  embedding model needs its own measurement.

## 9. How to re-run

```bash
node scripts/verify-phase2.mjs      # real PDFs, live embeddings, BM25 vs hybrid
node --expose-gc scripts/bench-retrieval.mjs   # latency and memory
```
