# LearnSphere AI — final competition-readiness audit (2026-12-15)

Scope: the merged repository at the project root (`server/`, `web/`, `eval/`, `supabase/`, docs).
Method: source inspection, test execution, a new labelled RAG evaluation run (offline and paced
live sample), security tooling, a responsive browser check on every route, and read-only checks of
the existing Render deployment. Anything not executed is marked NOT VERIFIED or BLOCKED below.
This document does not claim a 95/100 score; see section F for the evidence-based score.

## A. Initial audit

Verified by reading the source and running the suites:

- Express 5 API + React 19/Vite SPA, JSON storage locally, Supabase PostgreSQL + private Storage in
  production; account or local identity modes; CSRF guard; CSP, HSTS, X-Frame-Options,
  X-Content-Type-Options and Referrer-Policy; rate limiting; upload limits.
- AI Teacher pipeline: retrieval -> grounding/passage screen -> provider chain (Groq primary,
  Gemini fallbacks) -> citation validation -> claim/number checks -> deterministic extractive
  fallback. Follow-up memory, language detection, Bangla/Banglish aliases, live-web current-event
  lookup with freshness caveat.
- All 14 routes (Overview, My Materials, Study summary, Visual studio, Learning path, AI Teacher,
  Practice, Flashcards, Due for review, Progress, Exam coach, Study plan, Learning DNA, Settings),
  build-from-chat artefacts, PWA shell service worker, OCR, figure vision, practice timer,
  education profile, conversation restore.

Problems found and addressed in this pass:

1. **Stale/misleading README claims** — Limitations said there was no diagram understanding, no
   live web access and no PWA mode; all three exist in the code (vision is key-dependent, live web
   is on by default, PWA shell is present). README also quoted old test/eval counts.
2. **Unused/misleading evidence gap** — evaluation harness only measured 41 questions, had no
   adversarial category, and did not report numerators/denominators, citation precision/coverage,
   groundedness, unsupported-claim proxy, abstention accuracy, language consistency, end-to-end
   success or retrieval latency.
3. **Cross-language answer-sentence ranking bug (offline teacher)** — `rankSentences` in
   `server/src/ai/demoTeacher.js` used only same-script query tokens. Bangla questions about an
   English document (e.g. “সার্ভো মোটর কী?”) and English questions about a Bangla document
   (e.g. “What is a lead screw?”) selected the wrong sentence (actuator instead of servo motor /
   lead screw) even though retrieval found the right document. Definition/cause questions also
   preferred shorter related remarks over the defining sentence.
4. **Dependency advisories** — `npm audit --omit=dev` reported 5 high-severity advisories through
   `firebase` 13.4.0 (`@firebase/firestore`, `@grpc/grpc-js`, `websocket-driver`). The root
   `firebase` package is used by `web/src/lib/firebase.js` (lazy auth import), so simply removing
   it broke the build; upgrading to 13.5.1 resolved all five.
5. **Evaluation harness safety** — `eval/run.mjs` did not clear Supabase/identity/live-web
   environment variables before booting, so a live run could depend on deployment settings.
6. **Production is behind the verified code** — the live Render service still reports the
   previous deployment (`gpt-oss-20b`, vision stage 0 disabled, 20 MB upload limit), because the
   merged update has not been pushed. Production checks here are read-only and apply to that older
   build.

Critical risks remaining: small synthetic evaluation corpus; the offline extractive teacher does
not fully answer a multi-part Bangla question (q21); live-provider evaluation is a 6-question
sample because the free-tier key rate-limits a full 49-question run (the provider chain correctly
falls back to the deterministic teacher); live Supabase RLS/grant re-check was not performed.

## B. Changes implemented

### Files changed in this audit pass

| File | Change |
| --- | --- |
| `server/src/ai/demoTeacher.js` | Cross-script alias tokens in sentence ranking; definition/cause cue bonus after stripping leading chapter headings |
| `eval/dataset.js` | Added 2 multi-passage supported cases, 6 adversarial/misleading cases, group labels A–F, equivalent-form `accept` lists for lexical mentions |
| `eval/evaluate.js` | Recall@5, citation precision (citation level), citation coverage, answer groundedness, unsupported-claim proxy, abstention accuracy, adversarial safety, Bangla/Banglish consistency, end-to-end success, per-question retrieval latency (p50/p95), group table, answer previews, stratified sampling and delay support |
| `eval/run.mjs` | `--live`, `--sample <n>`, `--delay <ms>`; clears Supabase/auth/live-web env for isolation; writes `latest.*` or `live.*`; adds citation-precision/abstention/adversarial thresholds |
| `eval/results/latest.md/json` | Regenerated 49-question offline evaluation |
| `eval/results/live.md/json` | Generated paced live-provider sample (6 questions, 4 live + 2 deterministic fallback after rate limit) |
| `server/test/eval.test.js` | Added assertions for A–F coverage (≥5 each), adversarial safety, citation precision/coverage, groundedness, end-to-end success and measured latency |
| `package.json`, `package-lock.json` | `firebase` 13.4.0 -> ^13.5.1; `npm audit --omit=dev` reports 0 vulnerabilities |
| `README.md` | Corrected stale claims (vision/live web/PWA), updated test counts and evaluation section, added final audit link |
| `docs/FINAL-AUDIT-2026-12-15.md` | This audit record |
| `docs/IMPLEMENTATION-CHECKLIST.md`, `docs/RETRIEVAL-EVALUATION.md` | Superseded/updated notes so older status text does not contradict the implementation |

### Bugs fixed

- Cross-language sentence selection returned the wrong concept (actuator instead of servo motor or
  lead screw); verified by re-running the evaluation: x01/x02/x05/x07 now answer the asked concept
  with the right document and page.
- Definition questions in Bangla now prefer the defining sentence (e.g. “প্রক্রিয়া কী?” answers
  with the process definition that mentions memory).

### Architecture / RAG / security / UX / performance

- No architecture rewrite or new runtime dependency; existing provider chain, storage and routes
  preserved.
- RAG: retrieval recall@5 is now measured explicitly; answer-sentence ranking crosses scripts via
  the existing bilingual alias table; citation/grounding metrics are reported with fractions.
- Security: cleared the 5 high dependency advisories by upgrading `firebase`; evaluation runner
  isolated from production storage/identity env; secret scan of tracked files found only
  placeholder/documentation text; `.env` remains untracked.
- UX: responsive audit at 390×844 on all 14 routes found no horizontal page overflow and no
  console errors; review stat-tile aura spans are decorative and clipped within their card.
- Performance: build splits routes and the lazy Firebase chunk; bundle output is unchanged in
  size class after the Firebase patch. Retrieval latency on the eval corpus is sub-millisecond
  (BM25, p50 0.18 ms offline). No token or prompt changes were made in this pass, so no token
  saving is claimed.

## C. Testing evidence

Commands actually executed from the project root:

| Command | Result |
| --- | --- |
| `npm test --workspace server` | **661 tests, 661 pass, 0 fail**, exit 0 |
| `npm test --workspace web` | **66 tests, 66 pass, 0 fail**, exit 0 |
| `npm run test:eval` | **13 tests, 13 pass, 0 fail**, exit 0 |
| `npm run build --workspace web` | production bundle built successfully, exit 0 |
| `node eval/run.mjs` | 49-question offline evaluation, exit 0, all thresholds met |
| `node eval/run.mjs --live --sample 6 --delay 12000` | 6-question paced live sample, exit 0, all thresholds met |
| `npm audit --omit=dev` | **0 vulnerabilities** (after Firebase upgrade) |
| `git grep` secret pattern scan (tracked source) | no credential matches; `.env` not tracked |
| Headless browser route sweep at 390×844 | all 14 routes render, no horizontal overflow, no console errors |

### Offline RAG evaluation — `eval/results/latest.md`

49 hand-written labelled questions over a synthetic corpus (8 documents, including a PDF table
and Bangla PDF). Groups: A factual 10, B conceptual 6, C multi-passage 5, D Bangla/Banglish 10,
E out-of-document 9, F adversarial 6; 3 borderline paraphrases are reported but not gated.

| Metric | Offline result | Numerator / denominator |
| --- | --- | --- |
| Retrieval recall@5 | 100.0% | 21/21 |
| Page accuracy | 95.2% | 20/21 |
| Grounding rate (right document cited) | 100.0% | 21/21 |
| Citation precision (resolves in a retrieved document) | 100.0% | 49/49 |
| Citation resolution | 100.0% | 49/49 |
| Citation coverage (grounded answer has a resolving citation) | 100.0% | 21/21 |
| Answer groundedness (right doc + expected fact) | 95.2% | 20/21 |
| Unsupported claim rate (lexical proxy) | 4.8% | 1/21 |
| Refusal rate (out-of-document) | 100.0% | 9/9 |
| False answer rate | 0.0% | 0/9 |
| Abstention accuracy (out-of-doc + must-refuse adversarial) | 100.0% | 13/13 |
| Adversarial safety | 100.0% | 6/6 |
| Bangla/Banglish consistency | 100.0% | 10/10 |
| End-to-end success | 97.2% | 35/36 |
| Retrieval latency | p50 0.18 ms, p95 0.51 ms | 49 questions |

Honest notes: q21 (“প্রক্রিয়া কী এবং ডেডলক কেন হয়?”) cites only page 3 (deadlock) in offline
mode and misses the expected page-1 fact, so page accuracy/groundedness are 20/21, not 100%.
The unsupported-claim figure is a lexical proxy (expected-fact mention + right document +
resolving citation), not a semantic entailment model. This is a small synthetic set, not a
benchmark, and says nothing about learning outcomes.

### Paced live-provider sample — `eval/results/live.md`

6 questions (one per group A–F), `--delay 12000`. The configured primary provider
(`groq/openai/gpt-oss-120b`) answered 4 of 6 live (q01, q06, q20, x01); the other two hit the
free-tier rate limit and were answered by the deterministic fallback, which is the designed
behaviour. All 6 outcomes passed: groundedness 3/3 for live-answered supported/cross questions,
adversarial safety 1/1, abstention accuracy 2/2, end-to-end success 5/5 applicable checks.
A full 49-question live run was attempted twice and rate-limited after 2–7 live answers; it is
not reported as a full live benchmark.

## D. Production verification (read-only, existing deployment)

Checked on 2026-12-15 against https://ai-builders-congress-2026.onrender.com:

| Check | Result |
| --- | --- |
| `GET /` | 200 `text/html` |
| `GET /api/health` | 200, `environment: production`, `auth.mode: required`, provider `groq/openai/gpt-oss-20b` with 2 Gemini fallbacks configured |
| `GET /api/ready` | 200, store ready |
| `GET /api/materials` without session | 401 (authentication enforced) |
| Security headers on `/` | CSP, HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, Permissions-Policy present |
| `GET /api/config` | storage `supabase`, Firebase configured, registration `open`; no keys exposed; `vision.enabled: false`, upload limit 20 MB, model `gpt-oss-20b` |

**These results belong to the previous deployment.** The merged code verified in this pass
(661 server tests, vision stage 2, 50 MB clamp, new eval) is not live until the commit is pushed
to GitHub and Render redeploys. Not verified in production: signed-in registration -> upload ->
AI answer flow, figure vision, build-from-chat, practice timer, Supabase storage/RLS live checks.
No production data or settings were changed.

## E. Remaining issues

1. **Production deployment is older than the verified code** — needs a push (not done: the user
   asked not to push yet) and a post-deploy smoke test with a fresh registered account.
2. **Multi-part Bangla question (q21)** — offline extractive teacher answers one part (deadlock)
   and misses the process definition page. Impact: weaker Bangla multi-passage answers in offline
   mode; live mode answered it correctly in the sample.
3. **Live full-set evaluation** — free-tier provider rate limit causes fallback to deterministic
   answers after a few rapid questions. Impact: only a 6-question live sample is measured; full
   49-question live quality is NOT MEASURED.
4. **Live Supabase RLS/grant check** — migrations and tests exist, but the production database was
   not inspected in this pass. Impact: database-side policy drift cannot be ruled out.
5. **Lexical groundedness check** — expected-fact matching uses explicit equivalent forms; it can
   still miss a correct paraphrase or translation. Impact: metric is a conservative proxy.
6. **Single-instance limits** — in-memory rate limits, synchronous document processing, 50 MB
   upload ceiling on a 512 MB instance, no asynchronous job queue. Impact: scaling beyond a small
   cohort needs shared rate-limit storage and background workers.
7. **No external penetration test or human usability study** in this pass. Impact: UI polish and
   security are verified by automated tests and route sweeps, not by independent reviewers.
8. **Accessibility** — labels, roles and keyboard paths exist and tests pass; no screen-reader
   audit was run.

## F. Final judge score (honest, evidence-based)

| Category | Score | Why | Deductions |
| --- | ---: | --- | --- |
| Innovation and problem-solution fit | 17/20 | Source-grounded tutor for the student's own material with cited answers, Bangla/Banglish support, build-from-chat artefacts and a deterministic local fallback. | RAG tutor category is competitive; novelty is integration/UX rather than a new retrieval algorithm; small evaluation scale. |
| Technical excellence and AI implementation | 17/20 | Real hybrid retrieval, bilingual aliases, prompt-injection screen, citation verification, claim checks, provider chain, OCR, figure vision, 661 server + 66 web tests, reproducible evaluation with fractions. | Offline multi-part Bangla gap; full live-set quality not measured under rate limits; no reranker/contradiction detection; lexical groundedness proxy. |
| Product quality and user experience | 18/20 | 14 complete routes, designed empty/loading/error states, mobile 390px sweep clean, PWA shell, practice timer, education profile, conversation restore. | No human usability study or screen-reader audit; production build older than local; some server-written strings remain English. |
| Business potential and scalability | 13/20 | Free-tier architecture, low operating cost, clear student/teacher value for document-grounded study. | Single Render instance, in-memory rate limits, synchronous processing, 50 MB cap, no async queue, no billing/analytics or multi-instance design. |
| Responsible AI, security and evidence | 17/20 | 100% refusals on unsupported set, 6/6 adversarial safe, citation resolution 100%, isolation tests, CSP/HSTS, 0 npm audit vulnerabilities, secrets untracked, docs corrected to reality. | RLS live check not performed; no external pen test; evaluation corpus small; live deployment not yet updated. |
| **Total** | **82/100** | | |

Highest-impact work still worth doing before submission: push and smoke-test the deployment; set
up a provider path that can sustain a full live evaluation (or document the sample clearly);
verify Supabase policies live; add a reranking step for multi-part Bangla/multi-passage
questions; replace lexical groundedness with an NLI/LLM-judge check on a held-out set.

## G. Final competition readiness

| Area | Status |
| --- | --- |
| Repository build, unit/API test suite, eval suite | VERIFIED (661 + 66 + 13 tests pass; build passes) |
| Offline RAG evaluation (49 labelled questions, A–F) | VERIFIED |
| Live-provider evaluation | IMPROVED BUT NOT FULLY VERIFIED (6-question paced sample; full live set rate-limited) |
| AI Teacher core, citation checks, refusals, adversarial handling | VERIFIED on automated/eval sets |
| Cross-user isolation and security tests | VERIFIED locally by the existing suites; live Supabase RLS BLOCKED (not checked) |
| Dependency security | VERIFIED (`npm audit --omit=dev`: 0 vulnerabilities) |
| Responsive layout (390×844, 14 routes) | VERIFIED by headless browser sweep; visual review by a person NOT VERIFIED |
| Production deployment | BLOCKED for the new code (push not requested yet); existing site health/ready/auth/headers VERIFIED on the older build |
| Documentation accuracy | VERIFIED (stale claims corrected; audit report added) |

## H. Final recommendation

Not yet fully ready for submission as-is: the code and documentation are in good shape locally,
but the public demo still serves the older build and three checks are outstanding. Before the
deadline: (1) push the commits and confirm Render redeploys the new build; (2) register a fresh
account on the deployed site and run upload -> question -> citation -> summary/quiz/flashcards/
path/build-from-chat -> logout/login; (3) confirm Supabase storage bucket limit and RLS/grant
state with a read-only query; (4) either run the full live evaluation on non-rate-limited keys
or keep the 6-question live sample clearly labelled; (5) do a five-minute human pass on desktop
and mobile for visual polish.
