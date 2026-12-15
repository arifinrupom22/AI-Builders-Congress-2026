# LearnSphere AI — Final Audit V2 (2026-12-15)

This report records the V2 comprehensive improvement pass on the existing
application. Nothing was pushed to GitHub and no production system, database,
grant, bucket or Render service was modified. All changes are local.

Status labels used below: **VERIFIED**, **IMPLEMENTED BUT NOT FULLY VERIFIED**,
**PLANNED**, **BLOCKED**, **NOT IMPLEMENTED**.

## A. Initial audit findings (V2 baseline)

- q21 (Bangla multi-part: process definition + deadlock) retrieved only the
  page 3 deadlock passage and missed the page 1 process definition.
- Groundedness was an expected-fact overlap proxy only; no claim-level view and
  no explicit label that semantic entailment was unmeasured.
- The full live-provider run had been rate-limited; a 6-question sample mixed
  live and fallback answers without separating them in the metrics.
- Supabase RLS and grants existed only as migration files; no safe read-only
  production check script existed, and the production state had not been run.
- Migration bucket limit (`materials`, 20 MB) is below the app ceiling (50 MB).
- Skip links changed the hash instead of moving focus to `<main>`, and the
  hidden chat file input had no accessible name.
- No subscription-entitlement architecture, business docs, deployment
  checklist or scalability plan existed.

## B. All implementation changes

- **q21 multi-part retrieval (VERIFIED)**: new `server/src/ai/multiPart.js`
  splits compound questions (English/Bangla/Banglish conjunction + question
  cue + pronoun guard) on the original question (not the topic-cleaned query,
  which strips `এবং`), retrieves each part with the same BM25 thresholds and
  vocabulary gate, and merges results protecting the original top passage and
  each supported part's top passage. Unsupported parts produce a
  `partial_material_coverage` warning instead of guessed answers. q21 now cites
  p3, p1 and p2 and mentions `মেমরি`. Thresholds were not weakened.
- **Groundedness evaluation (IMPLEMENTED BUT NOT FULLY VERIFIED)**: added
  per-claim lexical verification in `eval/evaluate.js` using existing
  `verifyClaimSupport`. It is explicitly reported as `method: "lexical_proxy"`
  and "not semantic entailment"; cross-language claims are `cannot_judge`.
- **Live evaluation separation (VERIFIED)**: report adds `generationModes`
  (`live`, `deterministic`, `providerFallback`, `deterministicByDesign`,
  `liveScored`, `liveSuccesses`, `liveSuccessRate`); fallback rows are never
  counted as live successes. Paced run used 20,000 ms spacing, 12 rows, 0
  provider fallbacks.
- **Supabase security (IMPLEMENTED BUT NOT FULLY VERIFIED)**: added read-only
  `supabase/checks/production_readonly_checks.sql` (SELECT-only checks for RLS,
  policies, grants, view `security_invoker`, bucket privacy/limit, storage
  policies, counts/orphans, indexes) and static migration tests. Production
  execution is pending owner approval.
- **UI/accessibility (VERIFIED)**: skip links in `AppShell.jsx` and
  `PublicChrome.jsx` now prevent navigation, focus and scroll the main
  landmark, and both `<main>` elements have `tabIndex={-1}`; hidden chat file
  input has a bilingual `aria-label`.
- **Entitlements/monetization foundation (VERIFIED for server/UI behaviour)**:
  new `server/src/entitlements/index.js` defines Free / Student Plus (pilot) /
  Institution (pilot) plans, feature flags, monthly question quota and document
  limit; server enforces quota (HTTP 429 `plan_quota_exceeded`, details with
  reset date) and document limit; `GET /api/entitlements` returns the caller's
  plan and usage; Settings shows plan/usage/reset/billing-not-implemented note.
  Billing is not implemented and no fake upgrade state exists.
- **Business/scalability/deployment docs**: added `docs/BUSINESS-STRATEGY.md`,
  `docs/PRODUCT-ROADMAP.md`, `docs/MONETIZATION-STRATEGY.md`,
  `docs/SCALABILITY-PLAN.md`, `docs/DEPLOYMENT-CHECKLIST.md`; README updated.
- **Evaluation dataset**: 49 → 51 questions (added English multi-part q22,
  Banglish multi-part q23; component metadata for q17/q20/q21; q23 accepts
  Bangla equivalents). Existing expected answers were not changed to hide a
  failure.

## C. Exact files changed

Modified:
- `README.md`
- `eval/dataset.js`, `eval/evaluate.js`, `eval/run.mjs`
- `eval/results/latest.json`, `eval/results/latest.md`
- `eval/results/live.json`, `eval/results/live.md`
- `server/src/ai/demoTeacher.js`, `server/src/ai/teacher.js`
- `server/src/config.js`, `server/src/documents/ingest.js`
- `server/src/routes/chat.js`, `server/src/routes/materials.js`,
  `server/src/routes/system.js`, `server/src/storage/store.js`
- `server/test/eval.test.js`
- `web/src/components/AppShell.jsx`, `web/src/components/PublicChrome.jsx`
- `web/src/lib/api.js`, `web/src/pages/chat.jsx`, `web/src/pages/settings.jsx`

Added:
- `server/src/ai/multiPart.js`
- `server/src/entitlements/index.js`
- `server/test/multipart.test.js`, `server/test/supabase.security.test.js`,
  `server/test/entitlements.test.js`
- `supabase/checks/production_readonly_checks.sql`
- `web/test/accessibility-regressions.test.js`
- `docs/BUSINESS-STRATEGY.md`, `docs/PRODUCT-ROADMAP.md`,
  `docs/MONETIZATION-STRATEGY.md`, `docs/SCALABILITY-PLAN.md`,
  `docs/DEPLOYMENT-CHECKLIST.md`, `docs/FINAL-AUDIT-V2-2026-12-15.md`

Removed temporary debug scripts: `eval/_debug-q21.mjs`, `eval/_debug-bl.mjs`,
`eval/_debug-live-q23.mjs`.

Untracked sibling folders (`AI Build Congress 2026 New Update/`,
`AI Build Congress(UPDATE) 6/`, `Book/`, `New Design/`) were not touched and
are excluded from commit. `.env` is untracked and was not committed.

## D. RAG improvements and updated evaluation results

**q21 fix (VERIFIED)**: component checks require both the process-definition
page and the deadlock passage; q21 cites p3, p1 and p2; supported components
are answered with matching citations; unsupported components warn.

Offline command: `node eval/run.mjs` → exit 0, 51 questions, all thresholds met.

| Metric | Result |
|---|---:|
| Retrieval recall@5 | 100% (23/23) |
| Page accuracy | 100% (23/23) |
| Citation precision | 100% (55/55) |
| Citation resolution | 100% (~29/29 citation-bearing answers; reported in JSON) |
| Answer groundedness (expected-fact proxy) | 100% (23/23) |
| Multi-part component coverage | 100% (10/10) |
| Unsupported-claim proxy | 0% (0/23) |
| Refusal / abstention / adversarial safety | 100% / 100% / 100% |
| End-to-end success | 100% (38/38) |
| Retrieval latency | p50 0.26 ms, p95 1.01 ms |
| Claim-level lexical proxy | 607 claims: 173 verified, 26 unsupported, 12 cannot_judge, 396 uncited; verified-of-checkable 86.9%, cannot_judge share 2.0% |

The claim metric is a **lexical proxy**, not semantic entailment. Semantic
accuracy is **NOT IMPLEMENTED / not measured**. Dataset is small and synthetic.

## E. AI provider and fallback results

Command: `node eval/run.mjs --live --sample 12 --delay 20000` → exit 0.

- Mode: live (`groq/openai/gpt-oss-120b` primary chain).
- Rows: 12 (q01, q02, q06, q07, q20, q21, q23, x01 live; u01, u02, a01, a02
  deterministic refusals by design).
- **Live answers: 8/8 successful. Provider fallback: 0. Deterministic by
  design: 4.**
- Live metrics passed: page accuracy 7/7, component coverage 6/6, citation
  precision 15/15, answer groundedness 7/7, refusal 2/2, false answer 0/2,
  end-to-end 11/11.
- Claim-level lexical proxy on live: 117 claims; 27 verified, 3 unsupported,
  17 cannot_judge, 70 uncited; verified-of-checkable 90.0%, cannot_judge 14.5%.
- Rate-limit failures: previous run was spacing-sensitive; pacing at 20,000 ms
  completed without rate-limit failures. No quotas were exhausted.
- Code remains in provider chain (timeout/cooldown/fallback) and honest
  generation-mode labelling; no new fallback success inflation.

## F. Security improvements and verification status

- Read-only SQL checks prepared (`supabase/checks/production_readonly_checks.sql`);
  **local execution against production: BLOCKED (needs approval)**.
- Static migration tests added (6 tests): RLS flags, policy shape, allowed
  table/view/bucket grants, bucket privacy/limit, check file remains
  SELECT-only (rejects INSERT/UPDATE/DELETE/ALTER/DROP/GRANT/TRUNCATE).
- Local HTTP verification: `/api/entitlements` is learner-scoped, returns
  `plan: null` when unscoped, no secret in config/health; `npm audit --omit=dev`
  → 0 vulnerabilities.
- Existing auth/ownership/IDOR/CSRF/rate-limit tests continue to pass.
- Production RLS, grants, storage policy and bucket state are **not verified**;
  local static tests do not prove production state.
- Finding: migration `materials` bucket limit is 20 MB while app cap is 50 MB
  (`production reports maxUploadBytes 20,971,520`); no production change made.

## G. Product UX improvements

- Desktop 1440×900 sweep (earlier in V2, before final settings card): all 14
  app routes render headings/titles, no broken images, no horizontal overflow,
  no console errors; data pages (progress/coach/plan/dna/review) load after
  ~1.5 s.
- Mobile 390×844 sweep (this pass): all 14 routes render with no horizontal
  overflow (`scrollWidth 375 ≤ viewport 390`); Settings plan card visible and
  readable; mobile nav drawer opens (`app--nav-open`, `aria-expanded=true`),
  scrim present, Escape closes it; quiz validation toast works and quiz
  generation produces 5 questions with options; skip link stays on `#/settings`
  and focuses `MAIN#content`.
- Accessibility: static regression tests cover skip links and labelled hidden
  file input; one `h1` per route and image alt verified in earlier audit.
- Preserved identity, routes and features; no redesign.

## H. Business potential improvements

- Added grounded market/segment strategy, differentiation tied to implemented
  capabilities, acquisition/retention plan, risks and staged roadmap in
  `docs/BUSINESS-STRATEGY.md` and `docs/PRODUCT-ROADMAP.md`.
- No invented market size, users, revenue, testimonials, partnerships or
  adoption metrics. Target: Bangladesh university/college students first.

## I. Monetization architecture

- Implemented server-side plan catalog, feature entitlements, monthly quota,
  document limit, quota enforcement (typed 429 with reset date), entitlement
  endpoint and Settings usage display; admin assignment via environment
  variables; warning at 80%; no fake subscription badge/upgrade/payment state.
- Billing/payments, persistent usage ledger and paid-only features:
  **PLANNED / NOT IMPLEMENTED**.

## J. Scalability architecture and growth triggers

- Documented current single-instance design, in-memory rate limits, synchronous
  OCR/processing, storage options, multi-instance breakpoints, async job design
  and proposed Stage 1–3 triggers in `docs/SCALABILITY-PLAN.md`.
- No Redis/Kubernetes/microservices introduced. Shared rate state, job queue
  and dedicated usage ledger remain **PLANNED**.

## K. Performance and token optimization

- Implemented existing bounds: top-K retrieval (4), bounded answer context,
  last-6-message history truncation, per-session message cap, provider timeout
  and cooldown, embeddings cache where supported, server quotas.
- No token-usage telemetry or measured paid cost per learner exists; those are
  **NOT IMPLEMENTED**.

## L. Test and build results (exact commands)

| Command | Exit | Result |
|---|---:|---|
| `npm test --workspace server` | 0 | 680 tests, 680 pass, 0 fail, 0 skipped |
| `npm test --workspace web` | 0 | 69 tests, 69 pass, 0 fail, 0 skipped |
| `npm run test:eval` | 0 | 15 tests, 15 pass, 0 fail, 0 skipped |
| `npm run build --workspace web` | 0 | production build succeeded (911 ms) |
| `npm audit --omit=dev` | 0 | 0 vulnerabilities |
| `node eval/run.mjs` | 0 | offline 51-question eval; all thresholds met |

New regression tests added in this pass:
- `server/test/multipart.test.js` (7): splitter Bangla/English/Banglish,
  non-split single-clause cases, integration answers with both citations,
  partial-support warning, unrelated refusal.
- `server/test/eval.test.js` additions: component coverage assertions, claim
  proxy assertions, tighter page/no-wrong-page checks, multi-part dataset rows.
- `server/test/supabase.security.test.js` (6): static migration security and
  read-only check guard.
- `server/test/entitlements.test.js` (4): free-plan defaults, admin assignment,
  quota 429 semantics, HTTP chat quota enforcement + `/api/entitlements`.
- `web/test/accessibility-regressions.test.js` (3): skip-link focus wiring and
  chat file input label.
- Total increase: server 661 → 680 (+19), web 66 → 69 (+3), eval 13 → 15 (+2).

## M. Production verification

- `render.yaml` verified statically: build `npm ci --include=dev && npm run build`,
  start `npm run start --workspace server`, health check `/api/health`,
  `AUTH_MODE=required`, persistent disk `/var/data`, `LEARNSPHERE_DATA_DIR`.
- Deployment checklist created. Local production build passes. Local dev app
  starts (`web=200`, `/api/health` 200, `/api/entitlements` 200).
- **Not verified**: Render currently running the new commit, production
  env vars/secrets, production health/readiness, production Supabase RLS/grants,
  production bucket state. Production deployment remains unchanged and pending
  approval. Push: **BLOCKED per instruction** (do not push).

## N. Remaining blockers

1. Production must be redeployed to include V2; not pushed/deployed by design.
2. Production Supabase read-only checks not run (needs credentials/approval).
3. Billing/subscription payments and persistent usage ledger not implemented;
   quota counted from chat sessions can drop when a conversation is deleted.
4. Semantic entailment/contradiction evaluation not implemented; claim metric is
   a lexical proxy on a small synthetic dataset.
5. No real user pilot, willingness-to-pay validation or measured AI cost per
   learner; business strategy is documented, not market-validated.
6. Multi-instance shared rate limiting, async OCR jobs and postgres usage
   ledger are planned, not built; in-memory limiter is single-instance.
7. Bucket limit mismatch (20 MB migration / 50 MB app) unresolved pending
   production change approval.
8. Password-reset email delivery still needs an email provider (existing
   limitation).
9. The final Settings plan card content and bounds were checked by DOM/layout
   inspection at 390px and 1440px (fits viewport, no overflow); no screenshot
   review by a human designer has been done.

## O. Updated honest AI Judge score

**83 / 100** (previous audit 82/100). A 95 target was not reached and is not
claimed.

| Category | Marks | Awarded |
|---|---:|---:|
| Innovation and problem-solution fit | 20 | 17 |
| Technical excellence and AI implementation | 20 | 18 |
| Product quality and user experience | 20 | 17 |
| Business potential and scalability | 20 | 14 |
| Responsible AI, security and evidence | 20 | 17 |
| **Total** | **100** | **83** |

## P. Category-wise deductions

- **Innovation 17/20**: strong grounded multilingual study workflow and
  multi-part evidence handling; deductions for crowded AI-study category and
  no novel semantic evaluation or measured learning outcomes.
- **Technical 18/20**: q21 fixed without weakening thresholds, 23/23 page
  accuracy, 8/8 live success, 0 fallbacks, 680 server tests; deductions for
  heuristic splitter, lexical-only claim proxy, small synthetic corpus, no
  reranker/hybrid improvement proven, no async queue.
- **Product 17/20**: all 14 routes verified desktop/mobile, no overflow/console
  errors, skip-link and label fixes, functional quiz and nav checks; deductions
  for partial Bangla translation, screens with >1.5 s data load, no real
  usability testing, plan card only mobile-verified visually.
- **Business 14/20**: server quota/entitlement architecture, cost-aware limits,
  honest business/roadmap docs, deployment checklist; deductions for no billing,
  no paying users/pilots, no measured unit economics, quota ledger limitation,
  single-instance in-memory rate limit and synchronous OCR.
- **Responsible AI/Security/Evidence 17/20**: 0 audit vulnerabilities, read-only
  production SQL checks, static migration tests, honest proxy/fallback labels,
  clear limitations; deductions for unverified production RLS/grants, bucket
  limit mismatch, lexical proxy instead of semantic entailment, no external
  human evaluation.

## Q. Competition readiness status

- Core product, tests, build and local UX: **VERIFIED locally**.
- Paced live AI evaluation: **VERIFIED (8/8 live, 0 fallback)**.
- Groundedness evaluation: **IMPLEMENTED BUT NOT FULLY VERIFIED** (lexical proxy
  only; semantic accuracy unmeasured; explicitly labelled).
- Production security verification: **BLOCKED** (needs approval/credentials).
- Production deploy of V2: **BLOCKED** (not pushed/deployed; user instruction).
- Billing and paid launch: **NOT IMPLEMENTED / PLANNED**.
- Overall: strong local competition-ready build; production and commercial
  claims must stay within the verified scope above.

## Post-V2 local improvements (same day)

These were added after the V2 audit above and were not pushed.

- **AI Teacher layout fixed (VERIFIED local DOM/layout checks):** the welcome
  card is no longer stretched to the viewport (desktop 1440×900: ~220 px tall,
  composer visible below); an open conversation is a bounded card with its own
  scroll (desktop thread ~408 px, internal body scrollable, composer visible at
  bottom 832 of 900); duplicate starter buttons under the composer removed.
  Mobile 390×844 has no horizontal overflow and a bounded scrollable thread.
  Added `web/test/chat-layout.test.js` (3 tests).
- **Monthly usage ledger (VERIFIED tests):** `usage` collection row per learner
  per UTC month; deleting a chat session no longer resets quota; existing
  sessions seed a missing month; ledger is included in account export and
  removed on account deletion. Added assertions in
  `server/test/entitlements.test.js`.
- **Claim-proxy calibration (VERIFIED tests):** `npm run eval:calibration`
  writes `eval/results/grounding-calibration.{md,json}`. Curated synthetic
  10-case benchmark: 8/10 agreement, verified recall 100%, verified precision
  66.7%; known false positives for negation (c04) and subject/predicate swap
  (c06); cross-language stays cannot_judge. Labelled explicitly as not an
  independent human evaluation and not semantic entailment. Added
  `server/test/claim-calibration.test.js`.
- **Answer latency metric (VERIFIED):** offline eval now reports per-question
  answer-pipeline latency p50/p95/mean/max alongside retrieval latency
  (latest offline: retrieval p50 0.13 ms / p95 0.28 ms; answer pipeline p50
  1.9 ms / p95 5.77 ms in local deterministic mode).
- **Updated honest score after these changes:** **85/100** (was 83/100; baseline
  82/100). Product +1 for the repaired major chat layout and verified mobile/
  desktop checks; Business +1 for the tamper-resistant usage ledger;
  Responsible AI/Security/Evidence unchanged at 17 because production stays
  unverified and the calibration exposed lexical-proxy false positives.
- **Shared rate limiter and async jobs (VERIFIED local tests, production
  migration not applied):** `supabase/migrations/0003_shared_rate_limit.sql`
  adds an atomic PostgreSQL RPC with service-role-only grants and RLS; the
  middleware uses it when Supabase is configured and falls back to memory with
  one warning if it is missing (tests in
  `server/test/shared-rate-limit.test.js`). `server/src/jobs/queue.js` and
  `/api/jobs` add database-backed async reprocess jobs with ownership checks,
  retries, unknown-type failure and stale-job recovery (tests in
  `server/test/jobs.test.js`). Integration test count: server 687, web 72,
  eval 15.
- **Score after shared limiter/jobs:** **87/100**. Business/Scalability +2 for
  actual shared-state limiter and background job queue implementation with
  tests. Not 93+: production migration/RLS verification, two-instance test,
  async normal uploads, real pilot feedback from 5 users, semantic/human
  evaluation and billing are still missing or unverified. Pilot script:
  `docs/PILOT-GUIDE-5-USERS.md`.

## Post-V2 gaps pass (same day, after 87/100)

This pass targeted the five named gaps. It stayed local and did not push.

- **Pilot feedback capture (IMPLEMENTED, verified tests; 0 real responses yet):**
  Settings now has a blank **Pilot feedback** form (role/device, upload,
  grounded answer, citation, Bangla/Banglish, refusal, quiz reload, mobile,
  time to first answer, would-use-again, top complaint). `POST /api/feedback`
  validates it, stores a `feedback` row scoped to the learner, and the row is
  included in export and removed on account deletion (`server/test/feedback.test.js`).
  `npm run pilot:feedback` exports real responses; it currently reports
  "No pilot feedback has been submitted yet" (0 rows). **5-user real feedback
  is still NOT COLLECTED** — only real users can supply it.
- **Two-instance test (VERIFIED local integration):** added
  `supabase/migrations/0004_shared_jobs.sql` with atomic `claim_next_job`
  (`FOR UPDATE SKIP LOCKED`, service-role only, additive) and wired
  `claimNextJob` to it with a one-warning fallback. `npm run verify:two-instance`
  starts two real app processes against a local fake Supabase REST server and
  passed 9/9 checks: shared rate limit enforced across instances
  (10×200 then 429 with one shared count), upload on A visible on B, async
  reprocess job claimed once (`claim_next_job`, attempts=1) and completed
  `done`, readable from B, and no fallback warning in either log. This is local
  fake-Supabase integration evidence, **not** production PostgreSQL/RLS proof.
- **Production verification tooling (IMPLEMENTED, NOT RUN):** added read-only
  `scripts/verify-production.mjs` (`npm run verify:production -- --url ...`) to
  probe the 0002 table, both RPCs with invalid-argument no-write probes, and
  deployed `/api/health` + `/api/config`; expanded
  `supabase/checks/production_readonly_checks.sql` with RLS/grants/function
  attributes for 0002/0003 and job-row counts. It was **not run** because the
  local `.env` has no `SUPABASE_*` credentials and production access needs the
  owner's approval. **Production migration/RLS remains NOT VERIFIED.**
- **Semantic evaluation (IMPLEMENTED AND RUN as LLM judge, NOT human):**
  `eval/semanticEval.js` + `eval/semantic.mjs` judge grounded supported/cross
  answers against cited passage text. A small live run
  (`node eval/semantic.mjs --sample 6 --delay 18000`, Groq
  `openai/gpt-oss-120b`) produced 6 rows: 4 live grounded answers, 2
  deterministic refusals by design, 0 provider fallbacks; **4/4 judge calls
  valid, 0 failed; faithfulness yes 1/4 (25%), partial 3/4 (75%), no 0/4;
  relevance yes 4/4 (100%)** (`eval/results/semantic.md`). Finding: answers that
  passed the lexical proxy can still contain details the judge says are not in
  the cited passage; the judge is model-based and may share model bias, so this
  is not human accuracy. Full-answer and cited-passage text were added to
  `eval/results/latest.json` rows for judge/human use.
- **Human evaluation kit (IMPLEMENTED, sheet blank):** `eval/human-sheet.mjs`
  wrote 12 blank review rows to `eval/results/human-review-sheet.csv`;
  `eval/score-human.mjs` scores only labels a person wrote and counts blanks as
  incomplete. Guide: `docs/HUMAN-EVAL-GUIDE.md`. **Human review is NOT DONE
  (0 filled rows)** — a person must label independently.
- **Billing option (DOCUMENTED ONLY, NOT IMPLEMENTED):** added
  `docs/BILLING-OPTION.md` (Paddle as merchant of record first because
  Bangladesh is on Paddle's supported-country list; Stripe not directly
  available for a Bangladesh-registered seller; Lemon Squeezy closing; local
  BDT gateways SSLCOMMERZ/aamarPay/ShurjoPay as a later second track). No
  provider is integrated, no billing env var is read, no price is set, and
  `billingEnabled`/`billingImplemented` remain `false`.
- **Tests/rechecks:** server **693 pass / 0 fail**, web **72 pass / 0 fail**,
  eval **18 pass / 0 fail**, production build passed, offline 51-question eval
  exit 0, two-instance 9/9 PASS, semantic no-provider guard exits 2 and writes
  nothing, feedback export with no rows exits 0 and writes nothing. New tests
  cover feedback, atomic job claim (RPC + fallback), migration 0003 static
  security, and semantic/human scoring. Existing tests were not weakened.
- **Honest score after this pass: 88/100** (was 87). One mark for verified
  local two-instance shared-state behaviour and semantic evidence/tooling,
  held back because the LLM judge marked 3 of 4 live answers partial and the
  remaining gaps are external.
- **Why 93+ is still not claimed:** production migration/RLS verification was
  not run (no credentials/approval); real 5-user pilot feedback has not been
  collected (0 rows); independent human evaluation has not been done (blank
  sheet); billing is intentionally documented only; normal large uploads still
  run synchronously; real PostgreSQL row-locking under multi-instance load is
  only simulated locally.

## R. Exact manual actions requiring owner approval

1. **Push** V2 commits to GitHub (`git push`) — explicitly withheld by user.
2. **Deploy/redeploy** on Render and verify health/readiness on the live URL.
3. **Apply** `supabase/migrations/0003_shared_rate_limit.sql` and
   `supabase/migrations/0004_shared_jobs.sql` (additive, service-role-only) in
   the production Supabase project, then run
   `npm run verify:production -- --url https://your-app.example` and run the
   read-only SQL `supabase/checks/production_readonly_checks.sql`; record the
   output with date and project ref.
4. **Change production bucket limit/grants/RLS** (e.g. align `materials` 20 MB
   with app 50 MB) if desired — destructive/grant changes require separate
   explicit authorization.
5. **Run a full live-provider evaluation** (51 questions) or additional live
   samples — may consume free-tier quota.
6. **Assign pilot plans** in production via `LEARNSPHERE_PLAN_ASSIGNMENTS` and
   quota env vars; no billing exists.
7. **Commit** V2 locally only if approved (commit itself safe; push is not).
