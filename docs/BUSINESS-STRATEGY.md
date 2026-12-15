# LearnSphere AI — Business Strategy

Status of this document: strategy and market assumptions, clearly separated from
what is implemented today. No user counts, revenue, partnerships or market-size
figures in this document are invented; none have been measured.

## 1. Problem and target customer

**Primary segment (Stage 1): university and college students in Bangladesh who
study from their own lecture notes, slides and textbooks, in Bangla, English or
mixed Banglish.**

Persona: a second- or third-year student with 4–8 courses, revising from PDFs
and hand-written notes before quizzes and final exams. They need to understand
their *own* material, ask follow-up questions in the language they think in,
and practise with questions that come from course content rather than a generic
textbook.

Pain points:
- Generic AI chatbots answer confidently from general knowledge, not from the
  student's lecture slides, and do not show where an answer came from.
- Bangla and Banglish study questions are handled poorly by English-first
  tools, or force the student to translate notes.
- Students cannot tell when an AI answer is unsupported by their material.
- Private files are hard to protect with consumer chat tools.

Secondary segments, in order: coaching-centre teachers and private tutors;
self-directed learners (professional certification, admission tests); and
institutions that want a private, instructor-guided workspace (future tier).

## 2. Value proposition (implemented capabilities only)

- **Source-grounded tutoring** with page-level citations to the learner's own
  uploaded material, and an honest refusal when the material does not support
  an answer.
- **Bangla, Banglish and English** question support, including multi-part
  questions that need evidence from different pages.
- **Study workflows beyond chat**: summaries, quizzes with anti-cheat practice
  modes, flashcards and spaced review, visual studio, learning paths, exam
  coach, study plans, progress and Learning DNA.
- **Private-by-default data model**: each learner's library and conversations
  are scoped to their account; Supabase RLS denies direct client access.
- **Low-cost operation**: BM25 retrieval runs locally, free-tier Groq/Gemini
  providers are optional, and a deterministic extractive fallback keeps the
  product usable without an API key.

Differentiation is evidence-based, not a claim of superiority. Competitors in
the region include general chatbots, flashcard apps and coaching-centre LMS
tools. LearnSphere's defensible angle is grounded, multilingual study of the
learner's own documents in one workspace.

## 3. Acquisition channels (Stage 2 pilots)

- Campus ambassadors and university student clubs, starting with NITER and
  similar engineering colleges.
- Teacher demonstrations: a tutor uploads their own notes, sees page-cited
  answers, and shares a link with their class.
- Student communities (Facebook/WhatsApp course groups) with generated study
  resources shared as images or summaries.
- Referral codes tied to accounts — **planned**, not built. No referral UI or
  counters exist today.
- Institution pilots with a signed agreement; no public institution adoption
  is claimed.

## 4. Retention and learning outcomes

Implemented retention mechanics: persistent progress derived from recorded quiz
attempts and flashcard reviews, spaced review due queue, study plans, exam
coach, and learning profiles. Progress labels explicitly describe recorded
practice, not guaranteed knowledge.

Planned: revision reminders via email/notification provider, streaks with
honest activity definitions, and instructor-visible class progress for the
institution tier.

## 5. Cost structure and unit economics

The product is designed to run on free or low-cost tiers. Costs are:

- Render web service (single instance with persistent disk in the current
  blueprint); free-tier provider usage for Groq and Gemini; optional Supabase
  free tier for PostgreSQL and storage.

Token and request costs are bounded by: top-K passage retrieval, short answer
contexts, a six-message history window capped per message, per-learner monthly
question quotas (server-enforced, configurable), and per-IP rate limits. Live
provider availability and actual paid cost per learner have **not** been
measured; label any cost model as an estimate until billing data exists.

The entitlement layer (see `docs/MONETIZATION-STRATEGY.md`) is the control point
for cost protection before paid launch.

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Free-tier AI rate limits or provider outage | Provider chain with cooldown and fallback; deterministic local fallback; status labelled honestly |
| Hallucinated answers | Grounded prompt, citation validation, claim verification proxy, unsupported-answer refusal |
| Bangla/Banglish quality gaps | Dedicated cue handling, multi-part decomposition, measured evaluation rows |
| Data privacy incident | Account scoping, RLS deny-by-default, private bucket, no PII in logs |
| AI cost growth | Monthly plan quota enforced on the server; per-IP and per-route limits |
| Single-instance limits | Documented growth triggers in `docs/SCALABILITY-PLAN.md` |
| Misleading business claims | No fabricated traction metrics; staged roadmap separates verified from planned |

## 7. Stage plan

- **Stage 1 — Current verified product**: single-instance web app with accounts,
  grounded AI Teacher, study tools, evaluation suite and security checks.
- **Stage 2 — Pilot-ready**: institution pilot assignment via env-configured
  plans, deployment checklist complete, production RLS/grants verified, shared
  rate-state and background jobs when triggers are crossed.
- **Stage 3 — Scalable commercial platform**: billing integration, institution
  workspaces, shared job queue, multi-instance deployment, measured unit
  economics.
