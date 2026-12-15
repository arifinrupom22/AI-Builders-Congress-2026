# Implementation checklist

Status of each part of the master brief against the existing project.

> **Note (2026-12-15):** this file started as a phase-by-phase build plan. Some boxes below
> stayed unchecked after the feature was built in a later phase. Current verification status and
> final evaluation numbers are in `docs/FINAL-AUDIT-2026-12-15.md`.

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
- [x] Math rendering in answers (`web/src/lib/mathText.js`); extraction keeps formula text as
  plain text rather than a formula AST

## Phase 4 — Personalised learning

Already in the project:

- [x] Progress and Learning DNA from recorded attempts
- [x] Grounded quiz generation and scoring
- [x] Flashcard review queue derived from the learner's ratings
- [x] Study plan from a syllabus, with gaps and an editable schedule

Not built:

- [x] Weakness detection by topic from quiz attempts and flashcard ratings (see README
  "Weakness and mastery")
- [x] Adaptive quiz difficulty from the learner's own previous performance
  (`api.quiz.adaptive.test.js`)
- [ ] Full spaced-repetition scheduler (SM-2 style) with review history

## Phase 5 — Experience and accessibility

- [x] English/Bangla interface and language switching
- [x] Browser voice input and read-aloud (documented as browser speech, not a
  real-time audio conversation)
- [ ] Complete Bangla audit of every remaining server-written string
- [x] PWA manifest, service worker and offline app-shell cache (`web/public/manifest.webmanifest`,
  `web/public/sw.js`); API data is never cached and background sync is not built

## Phase 6 — Testing and evaluation

- [x] Existing suite kept green
- [x] New tests for readiness, HSTS and PDF validation
- [x] Expanded evaluation set: 49 labelled questions across groups A–F (direct, conceptual,
  multi-passage, Bangla/Banglish, out-of-document, adversarial; `eval/dataset.js`); OCR and hybrid
  retrieval have dedicated tests. Voice input relies on browser Web Speech APIs and is not
  covered by an automated browser test.
