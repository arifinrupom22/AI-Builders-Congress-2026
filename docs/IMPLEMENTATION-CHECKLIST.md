# Implementation checklist

Status of each part of the master brief against the existing project.

## Phase 1 — Security and reliability — done in this session (see docs/PHASE1-AUDIT.md)

- [x] Audit environment handling, tracked files, `render.yaml`
- [x] Verify auth, authorization, CSRF, CORS, upload limits, prompt-injection screen
- [x] Readiness probe `/api/ready` (503 when the store cannot answer)
- [x] HSTS on HTTPS connections
- [x] PDF header validation before storage
- [x] Additive index migration `0002_performance.sql`
- [x] Tests for each change
- [ ] Live Supabase RLS/grant re-check (deployment step, not code)
- [ ] Shared rate-limit store for more than one instance

## Phase 2 — AI intelligence — partly present, next phase

Already in the project:

- [x] BM25 retrieval with IDF coverage gate and vocabulary guard
- [x] Bangla / Banglish tokenisation and spelling expansion
- [x] Citation verification and unsupported-number removal
- [x] Teaching modes (`ANSWER_MODES`: explain, step-by-step, socratic, exam
  prep, deep, quick revision) and follow-up memory
- [x] Honest refusal when the material does not cover a question

Not built:

- [x] Vector/semantic retrieval with Gemini embeddings, stored per passage and
  reused (hybrid ranking: BM25 stays the gate, vectors re-rank and add a close
  paraphrase)
- [x] Graceful fallback to BM25 when the embedding provider fails or quota runs out
- [x] Learner isolation preserved in the vector path; `/api/config` shows the mode
- [x] Live embedding quality measured for English, Bangla and Banglish, and
  real PDFs tested (see docs/RETRIEVAL-EVALUATION.md)
- [x] Backfill writes vectors only (no passage delete/re-insert) and concurrent
  searches share one build
- [x] Latency and memory measured on 400 passages
- [ ] Reranking and contradictory-source detection
- [ ] Claim-level citation checking beyond the current sentence/number checks
- [ ] Explicit confidence indicator built from retrieval + verification signals

## Phase 3 — Document intelligence

- [x] PDF / DOCX / DOC / ODT / RTF / Markdown / text extraction
- [x] Heading-based chunking with page and section metadata
- [x] Damage detection and honest "not indexed" state
- [x] OCR for scanned PDFs and images (`tesseract.js`, `eng+ben`, per-page confidence)
- [x] Table extraction into citable passages
- [x] Figure extraction, durable crop storage and a review gallery
- [x] Figure description through a configured Gemini vision model, stored with
  labels and indexed for retrieval; unavailable when no Gemini key exists
- [ ] Math expression preservation

## Phase 4 — Personalised learning

Already in the project:

- [x] Progress and Learning DNA from recorded attempts
- [x] Grounded quiz generation and scoring
- [x] Flashcard review queue derived from the learner's ratings
- [x] Study plan from a syllabus, with gaps and an editable schedule

Not built:

- [ ] Weakness detection by chapter/topic from real attempt data
- [ ] Adaptive quiz difficulty from previous performance
- [ ] Full spaced-repetition scheduler (SM-2 style) with review history

## Phase 5 — Experience and accessibility

- [x] English/Bangla interface and language switching
- [x] Browser voice input and read-aloud (documented as browser speech, not a
  real-time audio conversation)
- [ ] Complete Bangla audit of every remaining server-written string
- [ ] PWA manifest, service worker, offline cache and sync

## Phase 6 — Testing and evaluation

- [x] Existing suite kept green
- [x] New tests for readiness, HSTS and PDF validation
- [ ] Expanded evaluation set (Bangla, Banglish, paraphrase, tables, contradictory
  sources, scanned documents)
- [ ] OCR, hybrid retrieval and voice tests (features not built yet)
