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
  admin-assigned; billing not implemented).

Known limitations are listed in `README.md` and in the final audit report.

## Stage 2 — Pilot-ready improvements

Planned next, in priority order:

1. **Verify production security state**: run `supabase/checks/production_readonly_checks.sql`
   as a read-only role and record the results. Confirm bucket size limit and
   RLS on the live project.
2. **Deploy current build** with explicit owner approval and complete
   `docs/DEPLOYMENT-CHECKLIST.md`.
3. **Dedicated usage ledger** for monthly AI quotas so deleting a conversation
   cannot reduce counted usage; include account-deletion cleanup.
4. **Shared-state rate limiting** when more than one instance is used (move
   in-memory limiter counters to PostgreSQL).
5. **Background ingestion jobs** for OCR, large PDFs and embedding rebuilds;
   report progress and retries; keep small uploads synchronous.
6. **Email delivery** for password reset and optional revision reminders.
7. **Pilot feedback loop**: instrument anonymised usage counts, measured live
   cost per active learner, and evaluation of real (consented) study questions.

## Stage 3 — Scalable commercial platform

Planned only:

- Billing provider integration with webhooks and server-owned subscription
  state.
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
