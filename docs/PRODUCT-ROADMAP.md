# LearnSphere AI — Product Roadmap

This roadmap separates verified current capability from planned work. Planned
items are not implemented and must not be described as available.

## Stage 1 — Current verified product

Implemented and tested in this repository:

- Account system with local demo mode and Firebase/password auth paths; CSRF
  protection; session cookies; account export and deletion.
- AI Teacher with BM25 retrieval, optional embeddings, page-level citations,
  multi-part decomposition (English, Bangla, Banglish), partial-support
  abstention, and a deterministic extractive fallback when no live provider is
  configured or reachable.
- Provider chain with Groq primary and Gemini fallbacks plus cooldown and
  fallback status separation from live model successes.
- Study tools: summaries, adaptive quizzes with practice modes and timers,
  flashcard decks and spaced review, Visual Studio, learning paths, exam coach,
  study plans, progress, Learning DNA, settings.
- PWA shell / offline support, accessibility fixes (skip links, labelled file
  input), responsive layouts across 14 routes.
- Evaluation harness with 51 labelled questions, offline and paced live modes,
  claim-level lexical verification proxy and 100% pass on offline thresholds.
- Read-only production SQL checks and static migration security tests.
- Server-side entitlement architecture (Free plan active; pilot plans
  admin-assigned; monthly usage ledger that survives conversation deletion;
  billing not implemented).

Known limitations are listed in `README.md` and in the final audit report.

## Stage 2 — Pilot-ready improvements

Planned next, in priority order:

1. **Verify production security state**: run `supabase/checks/production_readonly_checks.sql`
   as a read-only role and record the results. Confirm bucket size limit and
   RLS on the live project.
2. **Deploy current build** with explicit owner approval and complete
   `docs/DEPLOYMENT-CHECKLIST.md`.
3. **Shared-state rate limiting and background jobs** are implemented for
   Supabase deployments (atomic rate-limit RPC + async reprocess job queue +
   atomic `claim_next_job` RPC). A local two-instance test
   (`npm run verify:two-instance`) verifies shared limits and single-claim jobs
   against a fake Supabase server. Still planned: apply migrations `0002` and
   `0003` in production, run `npm run verify:production` and the read-only SQL
   checks on the live project, move normal large uploads into the queue, and
   add embedding rebuild jobs.
4. **Email delivery** for password reset and optional revision reminders.
5. **User feedback loop**: run the user feedback guide (`docs/USER-FEEDBACK-GUIDE.md`),
   use the in-app Settings feedback form and `npm run feedback:export` for real
   responses, instrument measured live cost per active learner, and evaluate
   real (consented) study questions. Semantic model-judge and human-review
   tools are in `eval/semantic.mjs` and `docs/HUMAN-EVAL-GUIDE.md`; results are
   not yet collected.

## Stage 3 — Scalable commercial platform

Planned only:

- Billing provider integration with webhooks and server-owned subscription
  state. The future option is documented in `docs/BILLING-OPTION.md` (Paddle
  merchant-of-record first, local BDT gateways later); not implemented.
- Institution workspace: cohorts, instructor dashboards, shared resources,
  role-based permissions.
- Multi-instance architecture with shared storage, shared limiter and job
  queue; a real database migration path for usage/job tables.
- Measured regional expansion beyond Bangladesh after Bangla/English quality
  and support capacity are proven.

## Explicit non-goals for now

- No Kubernetes, microservices, or paid vector databases before traffic and
  measured triggers justify them.
- No fabricated testimonials, adoption numbers, revenue projections or market
  size claims.
- No paid feature gating that hides currently available features from Free
  users.
