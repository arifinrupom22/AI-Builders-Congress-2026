<p align="center">
  <img src="logo.jpg" alt="LearnSphere AI" width="120" />
</p>

<h1 align="center">LearnSphere AI</h1>

<p align="center"><strong>Study from your own material, with a tutor that cites its sources.</strong></p>

<p align="center">
  <a href="https://ai-builders-congress-2026.onrender.com/"><img alt="Live demo" src="https://img.shields.io/badge/live_demo-open-2ea44f?style=flat-square" /></a>
  <a href="https://ai-builders-congress-2026.onrender.com/api/health"><img alt="API" src="https://img.shields.io/badge/API-health-46a2f1?style=flat-square" /></a>
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A520.11-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/react-19-61dafb?style=flat-square&logo=react&logoColor=black" />
  <img alt="Tests" src="https://img.shields.io/badge/tests-775_passing-2ea44f?style=flat-square" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" />
</p>

<p align="center">
  International AI Builders Congress 2026 · Challenge: <strong>AI Teacher</strong> · Team <strong>NITER_Parallax</strong>
</p>

---

## Live demo

| What | URL |
| --- | --- |
| **Web app** | https://ai-builders-congress-2026.onrender.com/ |
| **API** | https://ai-builders-congress-2026.onrender.com |
| **Health check** | https://ai-builders-congress-2026.onrender.com/api/health |

> One Render service serves the React app and the API on the same origin, so there is no
> cross-origin proxy in the path. It runs on a free instance: the first request after a quiet
> period can take up to ~30 seconds while it wakes, and a request that arrives before the
> instance is awake fails with a retryable timeout.

> **Large files:** the upload ceiling is 50 MB, enforced by the server. 1 GB is not supported yet:
> the 512 MB Render instance holds the upload in memory. Details are in
> `docs/PRODUCTION-AUDIT-2026-12.md`.

## The short version

LearnSphere AI is a source-grounded study assistant. Upload your own PDFs, notes or slides and
it becomes a tutor for **that material**: every answer cites the document, page and passage it
used, and when your files do not cover a question it says so and answers from general knowledge
instead of inventing a citation.

- **Grounded by default** — retrieval, citations, summaries, flashcards, quizzes and the study
  plan are built from your uploads, not from a model's memory.
- **Works offline** — with no AI key configured, the whole app still runs on a deterministic
  local engine. Extraction, BM25 retrieval, citations and quiz generation never call the network.
- **Bangla and English** — Bangla script, Banglish and English questions are understood, and the
  answer follows the language you asked in.
- **Honest about limits** — no grade prediction, no "mastery" claims, and current-affairs
  questions get an explicit freshness caveat instead of a confident stale fact.

## Problem and solution

### The Problem We Address

Students often struggle to understand complex academic topics, organize lengthy
study materials, prepare for examinations, and receive personalized academic
support. Traditional learning resources and generic AI assistants do not always
provide answers grounded in a student's own course materials.

### Our Solution

LearnSphere AI turns students' existing learning materials into an interactive
learning environment with:

- AI tutoring grounded in the learner's uploaded academic materials.
- Source and page-level citations for answer traceability.
- Multilingual learning support in English, Bangla and Banglish.
- Automated summaries, quizzes and flashcards built from the learner's own
  documents.
- Personalized learning paths and examination preparation.
- Study planning based on individual learning needs.

## Contents

- [Problem and solution](#problem-and-solution)
- [Features](#features)
- [How it works](#how-it-works)
- [The AI Teacher](#the-ai-teacher)
- [Quick start](#quick-start)
- [Project structure](#project-structure)
- [Configuration](#configuration)
- [Firebase and Supabase setup](#firebase-setup)
- [Accounts and security](#accounts-and-security)
- [Data and backups](#data-and-backups)
- [API](#api)
- [Personalised learning (Phase 4)](#personalised-learning-phase-4)
- [Accessibility, voice and offline learning (Phase 5)](#accessibility-voice-and-offline-learning-phase-5)
- [Testing](#testing)
- [User Feedback & Validation](#user-feedback--validation)
- [Final audit (2026-12-15)](#final-audit-2026-12-15)
- [Deployment](#deployment)
- [Privacy](#privacy)
- [Rotating a leaked API key](#rotating-a-leaked-api-key)
- [Limitations](#limitations)
- [Business impact and market opportunity](#business-impact--market-opportunity)
- [Built with](#built-with)
- [Team and licence](#team-and-licence)
- [Demo walkthrough](#demo-walkthrough)

## Features

| Area | What it does |
| --- | --- |
| **AI Teacher** | Cited answers from your material, multi-turn follow-ups, honest general-knowledge answers when your files do not cover it, and build-from-chat (flashcards, summary or visual map on request). |
| **My Materials** | PDF, DOCX/DOC, RTF, ODT, Markdown, plain text, PNG and JPEG. Scanned pages are read with on-server OCR (English and Bangla), tables are extracted with rows, columns and page numbers, and images are detected by page. Bangla and other Unicode file names are kept exactly as typed. The extraction result (pages, warnings, character count, OCR/table/image status) is shown for every upload. |
| **Study summary** | Revision notes built from your documents, with the same source citations. |
| **Visual Study Studio** | Concept maps, flowcharts, tables and timelines generated from the material, each traceable to a passage. |
| **Learning path** | A step-by-step route through the topics your material actually covers. |
| **Practice** | Quizzes generated from your own documents: definitions, recognition questions, or a mix. Each question is labelled with the section heading it came from, never with a file name. Scores are practice feedback, never a predicted grade. |
| **Flashcards & review** | Every card cites its source; the review queue is derived from your own ratings. |
| **Progress & Learning DNA** | An evidence profile of recorded attempts and ratings, with the counts behind each claim. |
| **Exam coach** | The next thing to practise, with the reason and the evidence shown. |
| **Study plan** | A syllabus mapped to your files, a daily schedule you can edit/pause/complete, and explicit gaps where nothing matched. |
| **Accounts** | Server-verified sessions, per-user data isolation, JSON export and account deletion. |
| **Sound** | Menu clicks are off by default and only play after you turn them on; an upload never makes a sound. |

## How it works

```text
┌────────────────────────────┐
│  React SPA (Vite)          │  routes, chat, quiz player, plan editor
└─────────────┬──────────────┘
              │  /api/*   (same origin)
┌─────────────▼──────────────┐
│  Express 5 API             │  auth, rate limits, CSRF, validation (Zod)
├────────────────────────────┤
│  BM25 retrieval            │  per-learner index, score threshold, passage metadata
│  Citation verification     │  strips citations that were not actually supplied
├────────────────────────────┤
│  AI provider chain         │  Groq → Gemini → Gemini, or the deterministic local engine
└─────────────┬──────────────┘
              │
┌─────────────▼──────────────┐
│  Storage                   │  Supabase (Postgres + Storage) or local JSON collections
└────────────────────────────┘
```

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 8, hand-written CSS (light/dark themes) |
| Backend | Node.js ≥ 20.11, Express 5 |
| Retrieval | In-house BM25 with Bangla/Banglish tokenisation, plus optional Gemini passage embeddings (hybrid search) |
| Documents | `pdfjs-dist`, in-house DOCX/ODT/RTF/legacy-DOC readers, `tesseract.js` OCR with `@napi-rs/canvas` page rendering, layout-based table detection |
| Validation | Zod schemas on every mutating endpoint |
| AI | Groq / Gemini / OpenRouter / Mistral / Cloudflare, with a local fallback |
| Auth | Firebase Authentication (email/password, email verification); ID tokens verified server-side |
| Data | Supabase PostgreSQL + private object storage (JSON files for local development) |
| Hosting | Render (SPA + API on one origin) |

### How answers stay grounded

1. Text is extracted from the upload and split into passages that keep document, page and
   heading metadata. When a Gemini key is configured, each passage also gets a vector that is
   stored beside it, so a rebuild never pays for the same text twice.
1a. Search runs BM25 first. Vectors re-rank the keyword hits and can add a close paraphrase
   whose wording differs from the notes. A vector-only match is accepted only when the question's
   vocabulary was understood and the cosine similarity reaches the configured threshold; the
   keyword gate and its refusal behaviour are unchanged. If the embedding provider fails or the
   quota runs out, search stays on BM25 and the response says `retrievalMode: "bm25"`.
2. A per-learner BM25 index is built from **that learner's ready documents only**. The learner
   filter is applied when the index is built, so a crafted query cannot reach another account's
   passages.
3. A passage is used only when its IDF-weighted query-term coverage reaches the configured
   threshold. Below it, the teacher refuses instead of answering from a weak match.
4. Citations are verified against the passages that were actually supplied; invented citations
   are stripped before display.
5. An answer that cites no retrieved passage is not shown as grounded. The model gets one
   constrained retry to add real `[S#]` citations; if it still does not, the answer is replaced by
   the extractive text built from the retrieved passages.
6. Each cited sentence is checked for numbers and quantities that its own passage does not state
   (for example a wavelength added to a page that never names one). One retry asks the model to
   remove them; anything that survives is removed from the answer, and an answer with nothing
   supported left falls back to the extractive text.
7. A citation opens the stored original PDF at the cited page in the built-in viewer (page
   navigation, fit width/page, full screen). The file is fetched with the session's own headers, so
   a signed-in learner can open their own document and another learner gets 404. A non-PDF source
   shows the cited passage instead.

There is **no separate "reasoning model" grading answers**. When a live provider is configured it
writes the wording of an answer or a quiz; correctness for quizzes is decided by the stored
answer key, and diagnostics are deterministic summaries of recorded answers. No component
estimates ability, predicts a grade, or claims mastery or learning gain.

## The AI Teacher

### Conversation memory and follow-ups

Each question is sent with the last few turns of the session. A short continuation ("aro bolo",
"eta bujhlam na", "example dao", "why?", "explain more") is treated as a follow-up: retrieval
re-runs on the previous question plus the new text, and the prompt tells the model to add new
detail instead of restating the previous answer. A follow-up also inherits the language of the
turn it continues, so a Bangla conversation does not flip to English because "aro bolo" is typed
in Latin letters.

Answers are normalised after generation: a Bangla answer gets Bangla section headings instead of
the English template, invisible zero-width joiners from copied Bangla text are removed, and stray
LaTeX escapes (`\(N\)`) are cleaned up. The body is never rewritten.

### Languages

A question written in Bangla script gets a Bangla answer. **Banglish** ("photosynthesis ki vabe
hoy", "Bangla e bujhao") is Bangla in Latin letters, so it also gets a Bangla answer; the tutor
prompt says so explicitly, because Latin letters alone used to be read as English. Retrieval
strips Banglish function words and expands known spelling variants, so a Banglish question can
still match English notes.

### Questions about current events

The model's training data has a cutoff, so "who is the prime minister now?" or "was there a
lockdown today?" is flagged as time-sensitive before generation. When `LIVE_WEB` is on (the
default), the server looks up dated public web results and the answer shows those sources with
their dates. The prompt forbids relying on memory for those facts. If the lookup is off,
unavailable or returns nothing, the answer carries a `time_sensitive_unverified` warning and
explains only the parts that do not change instead of presenting a stale fact as current.

### Provider chain

Set `LEARNSPHERE_AI_FALLBACK1_PROVIDER` and `LEARNSPHERE_AI_FALLBACK1_API_KEY` (up to three slots,
`FALLBACK2`, `FALLBACK3`) and a failing primary is skipped instead of failing the request: a
rate-limited Groq key hands over to a Gemini key, a bad key moves on immediately without burning
quota, and a 5xx is retried a few times first. The answer is tagged with the provider that
produced it, so the transcript and the logs say which key answered. If every provider fails, the
deterministic local teacher answers and the student is told what broke — the AI Teacher never
shows an error page for a provider outage.

## Quick start

Requires **Node.js ≥ 20.11.0**.

```bash
git clone https://github.com/arifinrupom22/AI-Builders-Congress-2026.git learnsphere-ai
cd learnsphere-ai
npm install
npm run dev
```

`npm run dev` starts the API on `http://localhost:8787` and the web app on
`http://localhost:5173` (ports auto-advance if taken). No configuration is required: with no AI
key the app runs in offline demo mode.

| Command | What it does |
| --- | --- |
| `npm run dev` | API + Vite dev server together |
| `npm run build` | Production web bundle in `web/dist` |
| `npm start` | Serve the API and the built SPA from one process |
| `npm test` | Full server suite against a real Express app |
| `npm run test:eval` | Offline grounded-answer evaluation set |
| `npm run samples:seed` | Regenerate the sample study files in `samples/` |

Upload the files in `samples/` from **My Materials** to try it immediately — they cover every
supported format, including Bangla PDF/Word/RTF examples. See [`samples/README.md`](samples/README.md).

## Project structure

```text
learnsphere-ai/
├── server/                  Express API
│   ├── src/
│   │   ├── ai/              provider chain, prompts, teacher, instructions
│   │   ├── auth/            accounts, sessions, Firebase token verification
│   │   ├── documents/       PDF, Word, ODT, RTF, text extraction
│   │   ├── retrieval/       tokenisation and BM25 index
│   │   ├── quiz/            grounded quiz generation
│   │   ├── flashcards/      cards, scheduling, review queue
│   │   ├── planner/         study plan generation and refresh
│   │   ├── routes/          HTTP endpoints
│   │   └── storage/         atomic JSON collections
│   └── test/                API, retrieval, security and evaluation suites
├── web/                     React SPA (Vite)
│   ├── src/pages/           dashboard, chat, materials, quiz, plan, settings…
│   ├── src/components/      shell, brand, shared UI
│   └── src/styles/          public and app themes
├── scripts/                 dev runner, sample generator
├── samples/                 generated demo material (8 formats)
├── supabase/migrations/    PostgreSQL schema, indexes and RLS
├── server/src/auth/firebase.js  Firebase ID-token verification
├── server/src/storage/supabase.js  Supabase adapters (records, passages, Storage)
└── render.yaml              web app + API deployment (Render)
```

## Configuration

Copy `.env.example` to `.env` in the repository root. Every value is optional; the app runs
without configuration. The full annotated list is in [`.env.example`](.env.example).

That one file is read by both sides: the server loads it with dotenv, and `web/vite.config.js` is
configured with `envDir` pointing at the repository root, so the `VITE_FIREBASE_*` web config is
found during a build. Vite still inlines only `VITE_`-prefixed values, so every other key stays
on the server.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `NODE_ENV` | `development` | `production` also switches the `AUTH_MODE` default. Set it in the process environment, **not** in `.env`: Vite reads `.env` during a build and would ship React's development bundle |
| `AUTH_MODE` | `required` in production, `local` otherwise | identity mode (see below) |
| `SESSION_TTL_DAYS` | `14` | account session lifetime |
| `AUTH_RESET_TTL_MINUTES` | `30` | password-reset token lifetime |
| `AUTH_DEV_RESET` | on outside production | return the one-time reset token to the page; `0` disables |
| `AUTH_REGISTRATION_POLICY` | `open` | `open` (anyone may sign up) or `closed` (no new accounts) |
| `FIREBASE_PROJECT_ID` | — | enables Firebase ID-token verification; the provider becomes Firebase |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | — | enables the Supabase data store (server-side only) |
| `SUPABASE_STORAGE_BUCKET` | `materials` | private bucket for uploaded originals |
| `VITE_FIREBASE_*` | — | build-time Firebase web config (public) |
| `VITE_WEB3FORMS_ACCESS_KEY` | — | build-time Web3Forms access key for Settings feedback email (public by design; rebuild after changing) |
| `TRUST_PROXY` | `0` | reverse-proxy hops to trust for `req.ip` |
| `CORS_ALLOWED_ORIGINS` | — | comma-separated origins allowed to call the API; the preflight allows `Authorization` for Firebase bearer tokens |
| `LEARNSPHERE_DATA_DIR` | `server/data` | storage directory |
| `LEARNSPHERE_AI_PROVIDER` | `none` | `none`, `groq`, `gemini`, `openrouter`, `mistral`, `cloudflare`, `custom` |
| `LEARNSPHERE_AI_API_KEY` | — | server-side only; never sent to the browser |
| `LEARNSPHERE_AI_MODEL` | provider default | model id |
| `LEARNSPHERE_AI_FALLBACK{1..3}_*` | — | ordered fallback providers |
| `AI_TIMEOUT_MS` | `45000` | per-attempt provider timeout |
| `RATE_LIMIT_PER_MINUTE` | `120` | per-profile ceiling; the per-IP ceiling is 4× this |
| `MAX_UPLOAD_MB`, `MAX_DOCUMENTS`, `RETRIEVAL_TOP_K`, `RETRIEVAL_MIN_SCORE` | see `.env.example` | limits and retrieval tuning |
| `OCR`, `OCR_LANGUAGES`, `OCR_MAX_PAGES`, `OCR_PAGE_TIMEOUT_MS`, `OCR_PAGE_SCALE` | `on`, `eng+ben`, `20`, `60000`, `2` | local OCR for scans and images; see [document intelligence](docs/DOCUMENT-INTELLIGENCE.md) |

## Accounts and security

Identity has two layers, and they are deliberately separate:

| Layer | Owner | What it proves |
| --- | --- | --- |
| **Firebase Authentication** | Firebase | who the person is (email verified, ID token signed by Firebase) |
| **Application data** | this server + Supabase | which rows that person may read or write |

Supabase Auth is **not** used anywhere. Firebase is the only identity provider.

### Identity modes

`AUTH_MODE` still selects what the deployment expects:

| Mode | Intended use | Identity |
| --- | --- | --- |
| `local` (development default) | one student on one machine, demo, judging | a browser-asserted study profile (`X-Learner-Id`) |
| `required` (production default) | any public or shared deployment | a verified Firebase ID token (when Firebase is configured, a cookie session is ignored) |

**`local` is not authentication.** The profile id is sanitised and every store query filters on it,
but anyone who can reach the API can send any profile id. Settings and `/api/health` say this
explicitly, and the server logs a warning at startup.

### Firebase Authentication

When `FIREBASE_PROJECT_ID` is set on the server and the `VITE_FIREBASE_*` web config is present at
build time, accounts are created and signed in through Firebase:

- **Create account** — the existing sign-up form calls Firebase Email/Password, sets the display
  name, and sends a verification link. The new account is then signed out immediately, so an
  unverified account never holds a session.
- **Email verification** — the server refuses an unverified token with `403 email_not_verified`.
  The UI shows "verify your email, then sign in" instead of a half-working account.
- **Login** — Firebase authenticates, the browser sends the ID token as
  `Authorization: Bearer <idToken>`, and the server verifies it before touching any data.
- **Logout** — Firebase clears its session and the server also drops any legacy cookie session.
- **Password reset** — the existing Forgot-password form calls Firebase's reset email when
  Firebase is configured. No reset token is ever shown on the page in that mode.
- **Resend and re-check** — an unverified account cannot sign in, so the sign-in screen offers
  "Resend verification email" and "I have verified my email". Both use the password already typed
  in the form, act on a session that is dropped again immediately, and report Firebase's own error
  when the send is refused (quota, rate limit, network).
- **Password endpoints closed** — with `FIREBASE_PROJECT_ID` set, `/api/auth/register`, `/login` and
  the password-reset routes answer `403 firebase_identity_required`. Otherwise they could mint a
  session that no email verification ever approved, and an account Supabase would key to a
  non-Firebase owner id.

Server-side verification (`server/src/auth/firebase.js`) is dependency-free: it pins `alg` to
RS256, selects Google's published certificate by `kid`, verifies the signature, checks `aud`,
`iss`, `exp`, `iat` and a non-empty `sub`, and only then treats the token as an identity. A token
that fails any check is rejected with `401 invalid_token` — the server never falls back to a
client-supplied uid.

The account row is created on the first verified request and keyed by the Firebase UID. A later
sign-in updates only `emailVerified` and the display name, so the account id — and therefore every
row it owns — stays stable.

### Registration and email verification

The account system starts clean: there is no seeded account, no invitation list and no default
password anywhere in the repository or the environment.

1. **Create account** — a visitor opens `/signup` and enters a name, email and password. The form
   calls Firebase Email/Password, sets the display name and asks Firebase to send a verification
   link. The new account is signed out immediately, so an unverified account never holds a session.
2. **Verify** — the person follows the link in that email. Until they do, the server refuses their
   token with `403 email_not_verified` and the UI keeps them on the verification screen instead of
   showing a half-working account. The same screen, and the sign-in error, offer **Resend
   verification email** and **I have verified my email**.

   If Firebase refuses the send (daily quota, rate limit, network), the account still exists and the
   screen says so: it is reported as a resend problem, never as a failed sign-up, because retrying
   the sign-up itself can only fail with `auth/email-already-in-use`.
3. **Sign in** — Firebase authenticates, the browser sends the verified ID token as
   `Authorization: Bearer <idToken>`, and the server verifies it before touching any data. The
   account row is created on that first verified request and keyed by the Firebase UID, so it is
   stable for the life of the account.
4. **Store** — the profile and every owned row (materials, passages, sessions, quizzes, attempts,
   flashcard decks and reviews, visuals, learning paths, study plans, learning profile) live in Supabase with
   `owner_id` set to that Firebase UID. The service-role backend filters every read and write by the
   UID from the verified token, so two accounts can never see each other's rows.

Registration can be closed on a deployment with `AUTH_REGISTRATION_POLICY=closed`; accounts that
already exist keep signing in. There is no email-based adoption of an older account row: an account
is only ever the Firebase UID that signed up for it.

### Sessions, CSRF and route protection

- Firebase requests are bearer-token requests: no ambient cookie, so no CSRF token is required —
  and the server ignores the CSRF header for them.
- Legacy password sessions remain a random 32-byte token in an **HttpOnly, SameSite=Lax** cookie;
  only its SHA-256 digest is stored. State-changing cookie requests must echo the session-bound
  CSRF token (`ls_csrf` → `X-CSRF-Token`), otherwise `403 csrf_failed`.
- Every API route except `/api/health`, `/api/config` and `/api/auth/*` answers **401** without a
  verified identity. The account id comes from the verified token or the session record — never
  from a request header or body.
- The frontend is route-driven: `/` is a public welcome page, `/login`, `/signup` and `/reset` are
  real forms, `/onboarding` is shown once to a new account, and any other route redirects a
  signed-out visitor to `/login?next=<path>`.
- `/api/account` exposes the profile, a JSON export of the caller's own data, and deletion.
  Export never contains a password hash; deletion removes every owned row and file.

### Secrets

| Value | Where it lives | Never |
| --- | --- | --- |
| `VITE_FIREBASE_*` | build-time web config (public by design) | — |
| `VITE_WEB3FORMS_ACCESS_KEY` | build-time web config (public by design) | — |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | server environment | browser, repository |
| `SUPABASE_URL` | server environment | — (public, but only used server-side) |
| `SUPABASE_SERVICE_ROLE_KEY` | server environment | browser, repository, logs |

The service-role key bypasses Row Level Security, so it exists only in the server process. The
frontend never receives it, and a test asserts that no configured secret appears in `web/dist`.
## Data and backups

Application data has one driver, chosen at startup by `server/src/storage/index.js`:

| Configuration | Driver | Use |
| --- | --- | --- |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` set | **Supabase** (PostgreSQL + Storage) | production, shared deployments |
| otherwise | JSON collections under `LEARNSPHERE_DATA_DIR` | local development, tests, offline demo |

A configured-but-unreachable Supabase stops the server at startup instead of silently writing to
local disk, so a deployment can never end up with half its data in a different store.

### Supabase schema

`supabase/migrations/0001_init.sql` creates the base schema, and is safe to re-run. The later
additive migrations add the performance index (`0002_performance.sql`), the shared rate-limit RPC
(`0003_shared_rate_limit.sql`) and the atomic job-claim RPC (`0004_shared_jobs.sql`).

| Object | Purpose |
| --- | --- |
| `records(collection, id, owner_id, data jsonb, created_at, updated_at)` | every application entity, one row each. `collection` names the type: `users`, `materials`, `sessions`, `quizzes`, `attempts`, `flashcard-decks`, `flashcard-reviews`, `studio-visuals`, `learning-paths`, `study-plans`, `auth-sessions`, `password-resets`. `owner_id` is the account id (the Firebase UID for Firebase accounts); account rows have no owner. |
| `material_passages(material_id, position, data jsonb)` | extracted, citable passages per uploaded document, read by material in page order |
| `profiles` (view) | account rows flattened for reporting: user id, Firebase UID, email, display name, provider |
| storage bucket `materials` | the uploaded originals, private, 20 MB per file |

Indexes cover the access paths the API actually uses: by collection, by owner, by collection +
owner, by `updated_at`, plus a GIN index on `data` and **unique** indexes on the Firebase UID and on
the lower-cased `emailKey`, so two accounts can never claim one identity or one address.

`data` holds the entity exactly as the API produces it. That is a deliberate choice: the tested
learning logic (retrieval, quizzes, flashcards, planning, progress) is unchanged, so its behaviour
cannot drift when the database changes, and a schema migration can normalise fields later without
touching a single feature.

The server implements this through two small adapters (`server/src/storage/supabase.js`): a
collection with `read()` / `update(mutator)` over `records`, and blob storage over
`material_passages` + the private bucket. The rest of the store — every ownership filter, every
"does this row belong to this learner" check — is the same code that runs against local files.

### User isolation and RLS

- Every store query is filtered by the identity resolved from the verified ID token (or the legacy
  session). A caller cannot pass another account's id: the server derives it, it is never an input.
- Row Level Security is **enabled** on `records` and `material_passages`, and `anon` /
  `authenticated` are revoked, so a leaked anon key reads nothing.
- The service-role key bypasses RLS by design. That is why the API checks ownership itself instead
  of assuming the database will.
- No permissive policy is defined for `anon` or `authenticated`: `auth.jwt()` belongs to Supabase
  Auth and a Firebase ID token never populates it, so a claim-based policy would be dead code. Only
  deny rules exist. `service_role` still needs table privileges even though it bypasses RLS, so the
  migration grants exactly the ones the store uses.
- Uploaded files are in a **private** bucket. They are only read through the API, after the same
  ownership check, and never exposed as a public URL.

### Migrating existing data

Nothing is moved automatically. The JSON collections and the Supabase tables are separate drivers,
and a deployment uses exactly one of them. To carry existing files into Supabase:

1. Apply all migrations in order: `supabase db push` (or paste `0001_init.sql` through
   `0004_shared_jobs.sql` into the dashboard).
2. For each collection file in `LEARNSPHERE_DATA_DIR` (`materials.json`, `sessions.json`, …, `users.json`),
   insert rows with `collection` set to the file name without `.json` and `owner_id` set to the
   row's `learnerId` (`users`, `auth-sessions`, `password-resets` have no owner).
3. Upload each file in `raw/` to the `materials` bucket under the material id.
4. Insert each `chunks/<material-id>.json` array into `material_passages` with `position` as the
   array index.

Account rows are keyed by the Firebase UID. A fresh deployment starts with no account rows at all:
the first row for a person is created by their own verified Firebase sign-up.

### Local JSON layout (development driver)

- JSON collections: `materials`, `sessions`, `quizzes`, `attempts`, `flashcard-decks`,
  `flashcard-reviews`, `studio-visuals`, `learning-paths`, `study-plans`, `users`,
  `auth-sessions`, `password-resets`
- `raw/` — the uploaded files
- `chunks/` — extracted passages per material

Writes are serialised per file and committed with a temp file + rename, so a crash cannot leave
truncated JSON (`server/test/storage.queue.test.js` covers it). Back up by copying that directory
while the service is stopped. A single instance is supported; multiple instances would need shared
storage and a shared rate-limit store.

### File names and encoding

A multipart upload delivers the file name as bytes, and the parser decodes those bytes as latin1. A
Bangla name such as `বাংলা-নোট.pdf` therefore arrives as `à¦¬à¦¾à¦‚à¦²à¦¾-à¦¨à§‹à¦Ÿ.pdf`. Before this
was handled, that mangled text was stored and then shown in the library, the citations, the quiz
source and the coach's concept list.

- `server/src/documents/filename.js` decodes the name back to UTF-8, and decodes only when the bytes
  really were UTF-8 (a round-trip test). A name that is already correct, or a genuine latin1 name
  such as `café.pdf`, is returned untouched, so a name is never decoded twice.
- New uploads store the correct name everywhere: material record, raw file, passages, citations,
  quizzes, flashcards and coach evidence.
- Records written before the fix are repaired **when they are read**, so an old document shows its
  real name without rewriting or deleting a row.
- A concept is the passage's section heading. When a document has no headings the label is
  `General concepts`; a file name is never used as a concept.

To rewrite old names in the stored data as well (optional, idempotent, no deletions):

```bash
node scripts/repair-filenames.mjs            # report only: which records would change
node scripts/repair-filenames.mjs --apply    # write the repaired names
```

Back up the data directory (or take a Supabase snapshot) before `--apply`. The script prints the
store it is working on, never deletes a record, and writes a record only when its name changed. It
uses the same configured store as the server, so it repairs Supabase deployments too.

## API

All routes are JSON and require a session in `required` mode (except the public ones noted).

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Status, provider chain, store counts (public) |
| `GET` | `/api/ready` | Readiness probe: 200 ready, 503 when the store or index cannot answer (public) |
| `GET` | `/api/config` | Public UI configuration (public) |
| `POST` | `/api/auth/register`, `/login`, `/logout` | Account lifecycle |
| `POST` | `/api/auth/password-reset/request`, `/confirm` | Password reset |
| `GET`/`POST` | `/api/materials` | List / upload study material |
| `GET`/`DELETE` | `/api/materials/:id` | One material, its passages, deletion |
| `POST` | `/api/chat` | Ask the AI Teacher (mode, length, material scope, session) |
| `GET` | `/api/chat/sessions`, `/api/chat/sessions/:id` | Conversation history |
| `POST` | `/api/summary` | Cited revision notes |
| `POST` | `/api/visuals/generate` | Concept map, flowchart, table or timeline |
| `POST` | `/api/learning-path/generate` | Step-by-step path |
| `POST` | `/api/quiz/generate` | Generate a grounded quiz |
| `POST` | `/api/quiz/:id/submit` | Submit answers, receive explanations with sources |
| `POST` | `/api/flashcards/generate` | Generate cards from material |
| `GET` | `/api/flashcards/due` | Review queue |
| `POST` | `/api/flashcards/:id/review`, `/snooze` | Record a rating / defer a card |
| `GET` | `/api/progress`, `/api/dna`, `/api/coach` | Evidence profile and next practice |
| `GET`/`PUT` | `/api/learning/profile` | Read or update the learning profile |
| `GET` | `/api/learning/revision` | Topic revision board |
| `POST` | `/api/learning/revision/focus` | Mark or unmark a topic for extra revision |
| `GET` | `/api/learning/analytics` | Verified quiz performance and evidence-based mastery |
| `POST` | `/api/plan` | Create a study plan from a syllabus |
| `PATCH` | `/api/plan/:id` | Edit schedule settings |
| `PATCH` | `/api/plan/:id/tasks/:taskId` | Mark done / pause / resume, or reschedule with `date` |
| `GET` | `/api/account/export` | Export the caller's data |
| `DELETE` | `/api/account` | Delete the account and its data |

## Personalised learning (Phase 4)

- **Learning profile** — one `learner-profiles` row per learner (subjects, goal, exam date,
  minutes/day, days/week, practice language, focus topics). It is created lazily and scoped by the
  same learner id as every other collection. No new table or SQL migration is needed: both storage
  drivers already store all collections in the existing records table. No new environment variables.
- **Weakness and mastery** — quiz answers and flashcard ratings produce per-topic evidence. A topic
  needs revision below 80% over at least 2 answered questions, or when at least half of its ratings
  are "Again"/"Hard". "Strong practice record" requires at least 6 answered questions across 2
  quizzes at 90%+, with no strong weak-rating signal. Fewer answers stay `insufficient`; nothing is
  called mastered from thin data. Quiz accuracy and mastery are shown as separate figures.
- **Repeated mistakes** — the same question text missed twice is counted per topic and listed in
  analytics, with its last source citation.
- **Adaptive quizzes** — `difficulty: auto` reads only the learner's own topic/all-topic attempts:
  fewer than 2 answers or under 60% starts at foundation; 6+ answers, 2+ quizzes and 85%+ unlocks
  challenge. Challenge sets mix MCQ, true/false and short answer; every question keeps a passage
  citation. Short answers are compared after case, punctuation and whitespace normalisation. The
  accepted answer is withheld until submission. Existing four-option default behaviour is unchanged.
- **Revision and planner** — the topic board merges quiz evidence, card due dates and learner-marked
  topics. Due dates still come only from card ratings. Plans accept profile defaults, schedule a
  5-minute break when the day is 45 minutes or longer, and report planned tasks on past dates as
  `overdueTasks`. The plan page lists those tasks with their planned date; the learner can move a task
  to a date between today and the exam, or mark it done. Rescheduling moves the same task and keeps
  its id, so the count cannot double. Done/paused tasks survive refreshes as before.
- **Analytics** — `/api/learning/analytics` returns verified quiz counts/accuracy, mastery counts under
  the published rule, repeated mistakes and the revision counts. The UI labels the two kinds of
  evidence separately and never turns them into one progress percentage.

## Accessibility, voice and offline learning (Phase 5)

- **Language** — English and Bangla are available across navigation, settings, quiz, planner,
  revision, analytics, errors and notifications. The choice is stored in
  `learnsphere.language` and restored on the next visit. Banglish input is detected for voice
  questions, and a mixed Bangla-English transcript is sent to the learner for review before it is
  asked. Uploaded documents are never translated automatically.
- **Voice** — dictated questions use the browser's speech recognition; answers can be read aloud
  with Play, Pause, Resume and Stop. Voice selection is per language, and a missing Bangla or
  English voice is reported in text instead of reading the wrong script. LearnSphere does not upload
  recordings; the browser or operating system speech service may process audio under its own policy,
  and the ask page says so before the microphone is used.
- **Installable PWA** — `web/public/manifest.webmanifest` gives the app a name, icons (192 and 512),
  standalone display and shortcuts. `web/public/sw.js` caches only public shell files in a versioned
  cache. It never handles `/api/*`; private material, decks and plans are kept in learner-scoped local
  snapshots instead (`web/src/lib/offline.js`). The service worker registers in production builds only,
  so development is never served stale assets.
- **Offline reading** — the last successful library, flashcard decks, review queue and study plan are
  saved per learner id and shown when the API cannot be reached. A banner says the copy is saved and
  which actions need a connection. New questions, quizzes, uploads, AI generation, deck creation and
  plan creation/refresh are online-only and are never imitated offline.
- **Safe sync** — only idempotent plan-task status changes are queued. Each queued change stores the
  status it was based on; on reconnect the server value is read first. If the task changed in the
  meantime, the queued change is not applied and the learner is told, so newer data is never silently
  overwritten. Date moves and plan edits stay online-only. Queues and snapshots are keyed by the
  signed-in account id (or the local study profile) and are cleared per learner.
- **Accessibility** — the shell keeps a skip link, visible `:focus-visible` states, keyboard-operable
  menus and labelled controls. Status changes use `role="status"`/`aria-live`, voice controls expose
  their state with `aria-pressed`, and Bangla text is marked with `lang="bn"` where the content
  language is known. Layouts remain responsive at phone and desktop widths.

### Browser compatibility and limitations

| Capability | Chrome/Edge | Firefox | Safari |
| --- | --- | --- | --- |
| Installable PWA | Yes | Yes (desktop; no iOS install prompt) | Add to Home Screen; no `beforeinstallprompt` |
| Service-worker shell | Yes | Yes | Yes (HTTPS/localhost only) |
| Speech recognition | Yes (online service) | No in most builds; text input remains | Limited; text input remains |
| Speech synthesis | Yes | Yes, depends on installed voices | Yes, depends on installed voices |
| Bangla TTS | Only if a Bangla voice is installed (see below); otherwise a text notice | Only if a Bangla voice is installed | Only if a Bangla voice is installed |
| Offline reading | Yes | Yes | Yes |
| Offline AI answers | Not supported | Not supported | Not supported |

Service workers need HTTPS (or `localhost`). Private browsing and full storage can disable snapshots;
read-aloud still works when the platform supplies a voice. Speech recognition and synthesis are
platform features, so availability cannot be guaranteed by the app.

### Adding a Bangla speech voice on Windows

The read-aloud control uses the voices the operating system and browser expose to
`speechSynthesis`. Windows 11 does not install a Bangla voice by default, so a machine with only
English voices will show the Bangla "no voice" notice and will not read Bangla text with an English
voice. To add one:

1. Open **Settings → Time & language → Language & region → Add a language**, choose **বাংলা
   (Bangla)**, and install it.
2. Under that language, open **Language options → Speech** and install the speech pack. (On some
   builds this appears as **Add voices** under **Settings → Time & language → Speech → Voices**.)
3. Restart the browser, then check **Read answers aloud** on a Bangla answer. Edge may also offer
   online voices when the page is online; these are not available offline.

To confirm which voices are present, run this in Edge DevTools:

```js
speechSynthesis.getVoices().map((v) => `${v.name} (${v.lang})`)
```

A voice with `lang` starting `bn` is required. Headless browsers report an empty voice list, so run
this in a normal window.

## Testing

```bash
npm test           # 775 tests (703 server + 72 web)
npm run test --workspace server  # server suite only, including real OCR
npm run test:eval  # 18 evaluation assertions over 51 labelled questions
npm run eval:calibration  # curated lexical claim-proxy calibration -> eval/results/grounding-calibration.md
npm run build      # production bundle
node eval/run.mjs  # offline RAG evaluation -> eval/results/latest.md
node eval/run.mjs --live --sample 12 --delay 20000  # paced live-provider sample
npm run verify:two-instance  # local two-process shared rate-limit/job test against fake Supabase
npm run verify:production -- --url https://your-app.example  # read-only production probe (needs Supabase keys)
npm run feedback:export  # export real in-app user feedback (never invents rows)
node eval/semantic.mjs --sample 6 --delay 18000  # LLM-judge sample (not human; uses provider quota)
node eval/human-sheet.mjs  # blank human-review CSV -> eval/results/human-review-sheet.csv
node eval/score-human.mjs <filled.csv>  # score labels written by a person
```

`npm test` boots the real Express app against a temporary data directory (no mocks) and covers
retrieval, grounding, uploads, quizzes, flashcards, the review queue, DNA, coach, study plans,
account isolation, Firebase token verification, rate limiting, CORS and secret handling. The
document-intelligence tests generate real scanned, mixed and table PDFs and run Tesseract for
real (English, plus Bangla when a system font exists). `node scripts/verify-phase3.mjs` prints
OCR confidence and word accuracy, table cell accuracy and timings.
`npm run build` is also required before the "no key in the bundle" test can inspect `web/dist`.

### RAG evaluation (measured)

The reproducible evaluation set has **51 hand-written questions** over a synthetic corpus in six
groups (A direct factual 10, B conceptual 6, C multi-passage 6, D Bangla/Banglish 11,
E out-of-document 9, F adversarial/misleading 6; 3 borderline paraphrases are reported but not
gated). It includes English, Bangla and Banglish multi-part questions (q21, q22, q23) and
component-level page checks.

The offline run on 2026-12-15 (`eval/results/latest.md`, exit 0) measured: retrieval recall@5
100% (23/23), page accuracy 100% (23/23), citation precision 100% (55/55), citation resolution
100%, answer groundedness 100% (23/23) on the expected-fact proxy, multi-part component coverage
100% (10/10), unsupported-claim proxy 0% (0/23), refusal 100% (9/9), abstention accuracy 100%,
adversarial safety 100% (6/6), Bangla/Banglish consistency 100%, end-to-end success 100%
(38/38), retrieval latency p50 0.3 ms / p95 1.06 ms, answer-pipeline latency p50 3.77 ms /
p95 14.11 ms (local deterministic mode; live provider wait time is additional).

**Claim-level verification is a lexical proxy, not semantic entailment.** It checks citation
ids, numbers and content-word overlap against the cited passage; cross-language claims are
`cannot_judge`. Offline it measured 607 claims: 173 verified, 26 unsupported, 12 cannot_judge,
396 uncited; verified-of-checkable 86.9% and cannot_judge share 2.0%. Semantic entailment is
**not** measured by that proxy. A small optional LLM-judge sample (not human evaluation) ran on
6 live rows (4 grounded live answers, 0 judge failures) and labelled faithfulness yes 1/4,
partial 3/4, no 0/4 and relevance yes 4/4 (`eval/results/semantic.md`); the judge is a model and
can be wrong. Independent human review is still not done: the blank worksheet is
`eval/results/human-review-sheet.csv` (see `docs/HUMAN-EVAL-GUIDE.md`). A separate curated calibration (`npm run eval:calibration`,
`eval/results/grounding-calibration.md`) shows the proxy's known limits: 8/10 agreement with
synthetic labels, 100% recall for supported claims but 66.7% precision on verified claims; it
wrongly marked negation and subject/predicate-swap claims as verified, and marked cross-language
claims cannot_judge. This is not an independent human evaluation.

The paced live-provider run (`node eval/run.mjs --live --sample 12 --delay 20000`, exit 0,
`eval/results/live.md`) ran 12 rows: **8 live Groq answers, 4 deterministic-by-design refusals,
0 provider fallbacks**. Live successes are counted separately from deterministic and fallback
rows (live success rate 100%, 8/8). All headline live thresholds passed (recall/page accuracy/
component coverage/citation precision 100%; claim proxy verified-of-checkable 90.0%, cannot_judge
14.5%). These numbers describe a small synthetic set, not learning outcomes. Full audit and
deductions: `docs/FINAL-AUDIT-V2-2026-12-15.md` (earlier audit:
`docs/FINAL-AUDIT-2026-12-15.md`).

## User Feedback & Validation

We are collecting real-world feedback from students who try LearnSphere AI through an ongoing
Google Forms survey. The survey evaluates overall usability and user experience, AI response
quality and accuracy, usefulness of learning features, Bangla, English and Banglish language
support, user satisfaction, and bugs, issues and suggestions for improvement.

Feedback collection is ongoing, so no participant counts, ratings or findings are reported
here yet. Responses are shared only as a collected survey sheet in the
[survey response sheet](https://docs.google.com/spreadsheets/d/1dK12Ued2hFkvZBs3hyezMuJIcKpV8W86ycyqVOy8jtU/edit?usp=sharing);
respondents' personal information is not exposed.

## Final audit (2026-12-15)

The latest competition-readiness audit is recorded in
[`docs/FINAL-AUDIT-V2-2026-12-15.md`](docs/FINAL-AUDIT-V2-2026-12-15.md); the earlier audit is
[`docs/FINAL-AUDIT-2026-12-15.md`](docs/FINAL-AUDIT-2026-12-15.md). V2 covers the multi-part
retrieval fix, claim-level lexical proxy, paced live evaluation (8 live answers, 0 fallbacks),
read-only production SQL checks, accessibility fixes, entitlement architecture, business and
scalability docs (`docs/BUSINESS-STRATEGY.md`, `docs/PRODUCT-ROADMAP.md`,
`docs/MONETIZATION-STRATEGY.md`, `docs/SCALABILITY-PLAN.md`), deployment checklist
(`docs/DEPLOYMENT-CHECKLIST.md`), the test snapshot taken at that audit (680 server, 69 web,
15 eval; current counts are under [Testing](#testing)), build, audit (`npm audit --omit=dev`:
0 vulnerabilities), desktop and 390 px sweeps of all 14 routes, and an evidence-based judge score
with deductions.

## Deployment

The step-by-step pre/post deploy checklist is
[`docs/DEPLOYMENT-CHECKLIST.md`](docs/DEPLOYMENT-CHECKLIST.md). The Express server serves the API
and the built SPA on **one origin**, so a single Render service is the whole deployment:

| Service | URL | Serves |
| --- | --- | --- |
| Render | https://ai-builders-congress-2026.onrender.com | SPA + `/api/*` on one origin |
| Health check | https://ai-builders-congress-2026.onrender.com/api/health | provider chain, auth mode, store counts |

`render.yaml` runs `npm ci --include=dev && npm run build`, starts
`npm run start --workspace server`, health-checks `/api/health`, and mounts the persistent disk
described above. `--include=dev` is required: `NODE_ENV=production` is set for the build step too,
so npm would otherwise skip the devDependencies that Vite needs. The build writes `web/dist`, which
`server/src/app.js` serves, and `/api/*` is routed before the SPA fallback so an API path can never
be answered with `index.html`.

### Render environment variables

| Key | Value | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Set in `render.yaml`. Also selects `AUTH_MODE=required` as the default. |
| `LEARNSPHERE_DATA_DIR` | `/var/data/learnsphere` | Only used by the local JSON driver. With Supabase configured it is not read. |
| `AUTH_MODE` | `required` | Set in `render.yaml`; every API route except health, config and auth needs a verified identity. |
| `FIREBASE_PROJECT_ID` | e.g. `learnsphere-ai` | Enables Firebase ID-token verification. |
| `FIREBASE_CLIENT_EMAIL` | service-account email | Optional for token verification (the certificate is fetched from Google); required if you later use the Admin SDK. |
| `FIREBASE_PRIVATE_KEY` | service-account private key | Server-side only. Keep the `\n` escapes and wrap the value in double quotes. |
| `SUPABASE_URL` | `https://<project>.supabase.co` | Enables the Supabase driver. |
| `SUPABASE_SERVICE_ROLE_KEY` | service-role key | **Server-side only.** Never put it in a `VITE_` variable. |
| `SUPABASE_STORAGE_BUCKET` | `materials` | Optional; defaults to `materials`. |
| `CORS_ALLOWED_ORIGINS` | e.g. `https://<site>` | Optional now that the SPA is same-origin. |
| `VITE_WEB3FORMS_ACCESS_KEY` | Web3Forms access key | Public by design; inlined into the frontend at build time for Settings feedback email. Rebuild or redeploy after changing it. |
| `LEARNSPHERE_AI_PROVIDER`, `LEARNSPHERE_AI_API_KEY`, `LEARNSPHERE_AI_MODEL` | `groq`, the key, `openai/gpt-oss-20b` | Optional; without them the app runs in local demo mode. |
| `OCR`, `OCR_LANGUAGES`, `OCR_MAX_PAGES`, `OCR_CACHE_DIR`, `OCR_LANG_PATH` | `on`, `eng+ben`, `20`, OS temp, — | Local OCR. First use downloads the language model; `OCR_LANG_PATH` points at a bundled `tessdata` for offline deployments. |

Frontend Firebase values are **build-time** variables and must exist when `npm run build` runs:
`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
`VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`. They are
public by design; a build without them keeps the built-in password sign-in and never loads the
Firebase SDK.

`@napi-rs/canvas` ships a prebuilt Linux binary as an optional dependency: install with plain
`npm ci` (never `--omit=optional`). Tesseract language models are cached in the OS temp directory
(or `OCR_CACHE_DIR`), so a restart downloads them again. OCR itself is local; see
[`docs/DOCUMENT-INTELLIGENCE.md`](docs/DOCUMENT-INTELLIGENCE.md) for measured accuracy and limits.

**For any public deployment:** set `AUTH_MODE=required`, keep `TRUST_PROXY=0` unless a known proxy
is in front, and give the service a persistent disk when using the JSON driver.

### Firebase setup

1. Create a project at <https://console.firebase.google.com>.
2. **Authentication → Sign-in method → Email/Password → Enable.** Firebase sends the verification
   and reset emails itself; no mail provider or SMTP service is needed in this app. The client
   calls Firebase's own `sendEmailVerification` and `sendPasswordResetEmail`; the server never
   sends mail. Local (non-Firebase) mode keeps the development reset token documented above.
3. **Project settings → Your apps → Web app** — register the app and copy the `firebaseConfig`
   values into the `VITE_FIREBASE_*` variables above.
4. **Authentication → Settings → Authorized domains** — add the Render host
   (`ai-builders-congress-2026.onrender.com`) and `localhost` for development.
5. **Authentication → Templates** — review the verification and password-reset wording and sender.
   The verification template must stay enabled. The app asks for the link to return to
   `/#/login?verified=1`; that continue URL only works when the host is listed under
   **Authorized domains** (step 4). If the project rejects it, the app retries without a continue
   URL, so the email is still delivered and Firebase shows its own "email verified" page.
6. **Project settings → Service accounts → Generate new private key** — copy `project_id` to
   `FIREBASE_PROJECT_ID` and keep the JSON file out of the repository.
7. Nothing needs to be seeded under **Authentication → Users**: each person creates their own
   account from `/signup` and verifies the email Firebase sends (see
   [Registration and email verification](#registration-and-email-verification)).

### Supabase setup

1. Create a project at <https://supabase.com>.
2. **SQL Editor** — run all four migrations in order (`supabase/migrations/0001_init.sql`,
   `0002_performance.sql`, `0003_shared_rate_limit.sql`, `0004_shared_jobs.sql`), or use
   `supabase db push` with the Supabase CLI. They are idempotent: re-running them re-applies the
   `service_role` grants and forces the bucket private.
3. Confirm the objects exist: `records`, `material_passages`, the `profiles` view, and the private
   `materials` storage bucket. Also confirm the backend role can use them: with the service-role
   key, `GET /rest/v1/records?select=id&limit=1` must answer `200 []`. A `403 permission denied`
   means the grant block has not run.
4. Confirm RLS: both tables show **RLS enabled** and no policy grants `anon` access.
5. **Project settings → API** — copy the project URL to `SUPABASE_URL` and the **service_role** key to
   `SUPABASE_SERVICE_ROLE_KEY` (Render → Environment). Do not use the anon key here.
6. Restart the service. The startup log prints `Supabase storage connected`; a bad URL or key stops
   startup with an explicit message instead of writing to local disk.

### Verifying a deployment

1. `GET /api/health` → `200` with `environment: production`, the provider chain and store counts. `GET /api/ready` → `200 ready` when the data store and the retrieval index can be opened, `503 not_ready` when they cannot.
2. `GET /` → `200 text/html`; the referenced `/assets/*.js` and `.css` return `200`.
3. Create an account → the verification email arrives → the link verifies it → signing in before
   verifying returns `403 email_not_verified`, and the sign-in screen offers **Resend verification
   email**. If the mail never arrives, check the spam folder, the Firebase project's daily email
   quota, and **Authentication → Templates**: the verification template must be enabled.
4. Sign in verified, upload a document, ask a question, refresh the page: the material and the chat
   are still there.
5. Sign out and sign in again: the same data is still there (this is what proves persistence).
6. Sign in as a second account: the first account's library is not visible.
7. With the service-role key set, search `web/dist` for its value: it must not appear.

## Privacy

What leaves this machine, exactly:

- **With no provider key:** uploaded files, extracted passages and generated answers stay local.
  Two opt-out network features still run by default:
  - a question about current affairs is sent **as a search query** to Google News RSS and Wikipedia
    (`LIVE_WEB=off` stops it), and
  - a picture search for an answer sends its **topic words** to Wikimedia Commons
    (`ILLUSTRATIONS=off` stops it).
  Neither feature sends a document, a passage or the whole question text with your notes attached.
  The browser also loads its web fonts from Google Fonts.
- **With a provider:** the question, the retrieved passages for that request and the last few turns
  of the conversation are sent to the configured provider (and its configured fallbacks). Uploaded
  files are never sent whole, and the rest of the library is never sent. `GET /api/config` and the
  settings page show the provider and whether it states it trains on inputs.
- **With semantic retrieval:** passage text and the question text are sent to Google's Gemini
  embeddings API. Files, your profile id and conversation history are not sent. Google's free-tier
  data-use policy applies to that text. `EMBEDDINGS=off` keeps retrieval keyword-only, and the
  settings page says which mode is active.
- **With OCR:** scanned pages and image uploads are read by a local Tesseract engine. The page
  images and the OCR text never leave this server; the only network call is the one-time download
  of the Tesseract language model, which contains no document content. OCR text is still passage
  text, so with semantic retrieval on it is sent to Gemini embeddings like any other passage.
- Pictures are fetched by the server from Wikimedia Commons and cached; the browser requests them
  from this API with the session's own credentials, never from a third party.
- The API never logs question text, document content or keys. Request logs contain only method,
  path, status and duration.
- API responses are `Cache-Control: no-store`. Session cookies are HttpOnly and SameSite=Lax.
- Error messages are written for students and never include stack traces, filesystem paths or
  provider response bodies.

## Rotating a leaked API key

1. Revoke it in the provider dashboard (Groq, Google AI Studio, OpenRouter, Mistral or
   Cloudflare) and create a new one.
2. Put the new value in `.env` locally and in the host's environment variables (Render →
   Environment; never in a committed file). Redeploy or restart.
3. Confirm `.env` is ignored (`git check-ignore -v .env`) and purge the old value from any branch
   or history where it appears.
4. Run `npm test` — the secrets test fails if the configured key appears in `web/dist`, and checks
   that `.env.example` has blank placeholders.

Rotation is complete only when the old key is revoked at the provider.

## Monitoring (planned, not built)

The site has only been tested by the team on our own machines. No outside student has used it
yet, so we cannot say how it behaves with real traffic, real uploads or a slow provider. A
monitoring layer is the next step, kept as a design here rather than half-built code:

1. **Uptime and health.** Ping `GET /api/health` every minute from an external checker
   (UptimeRobot, Better Stack or a Render cron job). Alert when it is down, slow, or the store
   counts drop unexpectedly. The endpoint already reports provider chain, auth mode and counts.
2. **Errors.** Send server exceptions to an error tracker (Sentry or GlitchTip) with the request
   id that `requestContext` already assigns. Keep the current rule: no question text, document
   content or keys in any event.
3. **AI quality.** Count answers by `kind`, `generationMode`, `fallback`, invalid citations,
   unsupported quotations and stream errors. A rise in `no_materials`, `fallback` or
   `invalid_citations_removed` is a real defect signal, not noise. Sample a few answers per day
   for a manual read.
4. **Latency.** Record time to first streamed word and total answer time. The streamed route
   exists because waiting was the problem, so the first-word time is the number to watch.
5. **Privacy.** Aggregate counters only. Never store the question or the answer body for
   analytics, and never send them to a third party.

Until this exists, the honest status is: tested by the team, not yet by users.

## Limitations

Stated plainly so nobody plans around a feature that is not there:

- **Figure descriptions need a vision key.** Images and figures inside PDFs are detected,
  cropped and stored. When a Gemini key is configured, a vision model describes only visible
  labels and relationships, and the description is searchable and cites its page. Without a key,
  the gallery says the figure is not described. Handwriting, complex diagrams and very small
  labels can be misread.
- **OCR is local but not perfect.** Scanned PDFs and PNG/JPEG uploads are read by Tesseract
  (`eng+ben` by default) on this server, so no document leaves it for OCR. Measured on clean
  generated scans: 100% of English words and 90% of Bangla words, with occasional misread
  characters. OCR passages carry a confidence value and a warning. Handwriting, skew, stamps and
  other scripts are unreliable; `OCR_LANGUAGES` accepts only `eng` and `ben`.
- **OCR is capped and synchronous.** At most 20 scanned pages per document (60 s per page) are
  read during the upload, so a large scan waits; pages beyond the cap are reported, not dropped
  silently. `OCR=off` keeps the file and says plainly that it is not searchable. If the renderer
  or engine is missing, the upload reports `ocr_unavailable` instead of failing the file.
- **Table extraction is heuristic.** Tables are built from cell positions and need clear rows
  and columns. Merged cells, multi-line cells, borderless or rotated tables and tables spanning
  pages can be missed or split; the original page remains the authority.
- **A vector-only page with no text layer** is treated as blank/unsupported, because no embedded
  image exists to render.

- **Damaged text layers are refused.** A file whose text layer is more than 2% damaged characters
  is stored but not indexed: My Materials marks it **Text quality poor** and advises a clean
  re-export or OCR. Nothing is deleted. The original stays available for a later reprocess.
- **Live web answers depend on public source pages.** Time-sensitive questions use dated web
  results when `LIVE_WEB` is on; if the lookup fails or finds nothing, the answer keeps the
  explicit `time_sensitive_unverified` caveat. This is not a fact-checking service and does not
  cover every current topic.
- **PWA shell, not full offline mode.** A service worker caches the public application shell and
  manifest; API data stays on the server and private learner data is never cached by the worker.
  Voice input and read-aloud use the browser's Web Speech APIs. Recognition listens in one
  language per recording; Auto follows the typed draft or interface language, so mixed
  Bangla-English/Banglish may need a retry and transcript edit. LearnSphere sends the transcript
  with the question, not microphone audio, but the browser's speech service may process audio
  under its own policy.
- **Async queue covers reprocessing, not every upload yet.** Long OCR/re-index
  reprocessing can be queued with `{ "async": true }` and polled at `/api/jobs`;
  normal uploads and AI generation still run synchronously, bounded by
  timeouts. The shared PostgreSQL rate limiter needs
  `supabase/migrations/0003_shared_rate_limit.sql` applied; without it the
  server logs one warning and falls back to in-memory limits.
- **No billing or paid plans yet.** Plan entitlements are defined and enforced server-side
  (`/api/entitlements`, monthly AI question quota, plan document limit), but payment,
  subscription management and fake upgrade states do not exist. The default Free plan keeps
  all existing features and limits. Monthly AI usage is stored in a server-side ledger row per
  learner per UTC month, so deleting a conversation does not reset the quota; the ledger is
  included in account export and removed on account deletion. Older sessions seed a missing
  month on its first new question.
- **Interface translation is partial.** Welcome, sign-in, sign-up, reset, onboarding, the
  navigation shell, AI Teacher, citation viewer, quizzes, flashcards, studio, coach, settings and
  account screens are translated between English and Bangla. Some server-written free text (the
  coach's reason and disclaimer, quiz setup copy) and the plan editor still use English; Bangla
  and English *material* is handled end to end.
- **Password reset in local (non-Firebase) mode has no mail delivery.** With Firebase
  Authentication configured, the Forgot-password form calls Firebase's `sendPasswordResetEmail`
  and Firebase sends the reset email itself; the token is never shown on the page. The legacy
  local-account mode has no mail provider bundled, so it returns the one-time token to the page
  only where `AUTH_DEV_RESET` is allowed (outside production).
- **Rate limiting is per process by default.** One instance is exact; with Supabase configured,
  rate-limit windows and job claims are shared through the PostgreSQL RPC migrations
  (`0003_shared_rate_limit.sql`, `0004_shared_jobs.sql`), with in-memory fallback if the RPC is
  missing or fails.
- **No spaced-repetition algorithm changes**: the review queue derives from the learner's own
  ratings, and the plan only links to it.
- The shared `local` profile is never treated as an account and is never shown to a signed-in
  account. In account mode the browser profile id is ignored by the server for identity.

## Business Impact & Market Opportunity

### Our Vision

LearnSphere AI aims to make personalized, source-grounded learning support
accessible and affordable for students, starting in Bangladesh and expanding to
broader international markets.

### Target Market

**Initial market — Bangladesh**

- First priority: university and college students who study from their own
  lecture notes, slides and textbooks.
- School students.
- Coaching centres and private tutors.
- Educational institutions.

**Future market — International**

- Students in multilingual learning environments.
- Universities and educational organizations.
- Independent learners seeking personalized academic assistance.

Institution-level workspaces, cohort management and billing are planned, not
built yet. The current product is a single-learner workspace.

### Business Model

LearnSphere AI is designed around a proposed freemium business model. Billing
and payment processing are **not implemented** in this build. Server-side plan
quotas exist so that pilot plans can limit usage safely, and pilot plans can
only be assigned by an administrator through server environment settings.

| Model | Description | Status |
|---|---|---|
| Free Plan | Basic learning tools with server-enforced monthly question and document limits. | Active default |
| Student Plus | Expanded AI usage and advanced learning features through a subscription. | Proposed / pilot only |
| Institutional Licensing | Educational institutions access managed learning tools for their students. | Proposed / not built |
| Enterprise Solutions | Customized educational deployments and institutional integrations. | Proposed / not built |

These are proposed monetization pathways. Pricing, packaging and demand will be
validated through pilot programs and customer feedback, not assumed.

### Competitive Advantage

LearnSphere AI combines document-grounded tutoring, traceable citations,
multilingual interaction and personalized study workflows in one platform.

Its key differentiators include:

- Learner-specific document retrieval.
- Source-grounded responses with citation and supported-claim checks; claim
  checks use an explicitly labelled lexical proxy, not a semantic entailment
  score.
- Bangla, Banglish and English support, including multi-part questions.
- A deterministic local fallback when external AI providers are unavailable, so
  the product does not pretend a live model answered.
- An integrated learning workflow rather than a single-purpose chatbot.

### Scalability Strategy

Our initial approach prioritizes a cost-conscious architecture using
PostgreSQL-based persistence when Supabase is configured, private file storage,
and modular AI provider integration with fallback.

Implemented for shared-state deployments:

- Shared PostgreSQL fixed-window rate limiting through an atomic RPC, with
  safe in-memory fallback when the migration is missing.
- Monthly usage ledger, exported and deleted with the learner's account.
- Database-backed background job queue for async reprocessing/OCR, with
  learner ownership checks, attempt limits and `/api/jobs` status routes.

Planned improvements:

- Moving normal large uploads themselves to the async queue, not only
  reprocessing.
- Improved caching and retrieval efficiency.
- Usage monitoring and AI cost optimization based on measured token and request
  data.
- Institution-level access management and analytics.

### Social & Educational Impact

LearnSphere AI aims to reduce barriers to personalized academic support,
especially for students who face language challenges or cannot consistently
access individual tutoring. The long-term goal is to help students learn more
effectively from their own educational resources while staying transparent
about where AI-generated answers come from and when material support is
missing.

### Growth Roadmap

1. **Initial validation:** Pilot testing with students and collecting structured
   feedback.
2. **Product growth:** Improve learning quality, reliability, retention and
   subscription readiness.
3. **Institutional expansion:** Explore partnerships with universities, colleges
   and coaching centres.
4. **International expansion:** Adapt the platform for additional languages and
   educational systems.

*Business projections, pricing, user numbers and market expansion targets have
not been invented here. They will be validated through real-world usage and
customer research. Deeper strategy is in `docs/BUSINESS-STRATEGY.md`,
`docs/MONETIZATION-STRATEGY.md`, `docs/PRODUCT-ROADMAP.md` and
`docs/SCALABILITY-PLAN.md`.*

## Built with

Product direction, testing and review by **team NITER_Parallax**. Implementation and documentation
were developed in an AI-assisted workflow — pair-programming with **Claude** (Anthropic) and
**Codebuff** — with every generated change reviewed against the running app and its test suite.

## Team and licence

- **Product**: LearnSphere AI
- **Team**: NITER_Parallax
- **Competition**: International AI Builders Congress 2026, Challenge: AI Teacher
- **Licence**: MIT — see [`LICENSE`](LICENSE)

© 2026 LearnSphere AI

## Demo walkthrough

A three-minute judging path through the product:

1. `npm install && npm run dev` — API on 8787, web on 5173. Without an AI key the teacher,
   quizzes, summaries, flashcards and the plan still work from the deterministic local engine.
2. Open **My Materials** and upload several files from `samples/` (PDF, DOCX, Markdown and Bangla
   text). The extraction result, page count and warnings are shown for each one.
3. Open **AI Teacher** and ask something the material answers, e.g. "What is a database
   transaction?". The answer cites document, page and passage, and the retrieval panel lists the
   passages used.
4. Ask a follow-up ("aro bolo", "example dao"). It stays on the same topic and keeps citations.
5. Ask something outside the material ("what is a hash table?") to see the general-knowledge
   label, then a current-affairs question ("who is the prime minister now?") to see the freshness
   caveat instead of a confident stale fact.
6. Generate a **Practice** quiz, rate a couple of **Flashcards** in **Due for review**, then paste
   a syllabus in **Study plan** to show topics mapped to uploaded files, the gaps, and a daily
   schedule that can be edited and paused.

In production registration is open: each person creates their own account from `/signup` and verifies the email Firebase sends.
`AUTH_MODE=local` is the single-profile demo mode and is not authentication.

## Latest verified changes (2026-12-15)

- **Build from chat** — ask the AI Teacher "flashcards banao", "summary dao" or
  "visual map chai" and it creates that artefact for the selected material and links to the page.
- **Student education level** — School (Class 1–12, board, curriculum, group, institution),
  College (group and level), University (name, department, degree, year, semester) and Other.
  Stored on the learning profile, editable later, and used to adapt answer depth and examples.
- **Figure understanding** — stored figure crops are described by a configured Gemini vision
  model. Only visible labels and relationships are kept; the description is searchable and cites
  its page. Without a Gemini key the gallery says the figure is not described.
- **Practice timer** — 1, 2, 3 or 4 minutes (plus untimed). Time-up submits once; a failed submit
  can be retried.
- **Conversations** — rename and search, and opening a thread restores its own material selection
  and teaching mode.
- **Multi-part questions (V2)** — compound English, Bangla and Banglish questions are decomposed
  and each supported part retrieves its own evidence; q21 cites both the deadlock passage (p3)
  and the process definition (p1), and unsupported parts are called out instead of guessed.
- **Honest evaluation and quotas (V2)** — claim verification is reported as a lexical proxy (never
  semantic accuracy), live-provider answers are separated from deterministic/fallback answers in
  the report, and server-side plan quotas are defined in `docs/MONETIZATION-STRATEGY.md` (billing
  not implemented).
- **Post-V2 fixes** — the AI Teacher thread fills the desktop page and scrolls inside itself with
  the composer below; monthly plan usage lives in a server-side ledger so deleting a conversation
  cannot reset the quota; a curated calibration report shows the lexical claim proxy's known limits
  (8/10 agreement, negation/subject-swap false positives, never semantic entailment).
- **Shared state and async jobs** — with Supabase configured, rate-limit windows use an atomic
  PostgreSQL RPC (`supabase/migrations/0003_shared_rate_limit.sql`) with in-memory fallback; long
  OCR/re-index reprocessing can be queued via `POST /api/materials/:id/reprocess` with
  `{ "async": true }` and checked through `/api/jobs` (database-backed, learner-scoped, retries
  with max attempts). Supabase migrations now use unique versions `0001`–`0004`, fixing the
  duplicate `0002` migration failure in preview.
- **AI Teacher fixes** — comparison answers render as tables with the header written in the
  answer language (`Feature` in English, `বৈশিষ্ট্য` in Bangla) unless the student asks for a
  paragraph; live office lookup handles possessive country names and keeps the matching Wikipedia
  office article; conversation mode handles stacked acknowledgements and passes recent turns;
  voice auto-send is remembered in the browser (off by default). A comparison question is refused
  as material-backed when one compared term is missing from the material, so Material + AI gives a
  labelled general explanation instead of quoting an unrelated passage.
- **Summary and OCR fixes** — summaries exclude legacy-mapped and quarantined Bangla pages; OCR
  output drops scanner chrome and lone letters (`A`, `N`, timestamps, watermarks); key terms reject
  roman numerals, single-character Bangla option labels, numbers and stopwords; the default OCR
  page cap is 20 scanned pages.
- **User feedback, two-instance check and semantic/human tooling** — Settings has a blank User
  feedback form stored per learner and exported with `npm run feedback:export` (0 real responses so
  far); `supabase/migrations/0004_shared_jobs.sql` adds an atomic `claim_next_job` RPC, and
  `npm run verify:two-instance` passes 9/9 checks across two real app processes on a local fake
  Supabase (shared limit, shared upload, one-claim job); a small LLM-judge sample judged 4 live
  answers (1 yes, 3 partial, 0 failed; **not human evaluation**) and a blank 12-row human-review
  sheet is ready in `eval/results/human-review-sheet.csv`; production verification is prepared in
  `scripts/verify-production.mjs` but NOT run. Billing is still not implemented; the future option
  is documented in `docs/BILLING-OPTION.md`.
- **Verification** — 703 server tests (including 18 evaluation assertions), 72 web tests,
  production build, the 51-question offline RAG evaluation (`eval/results/latest.md`), a paced
  live-provider sample, the two-instance check and live browser checks of comparison tables,
  current-office lookup, summary OCR cleanup and Material + AI comparison fallback (see
  `docs/FINAL-AUDIT-V2-2026-12-15.md`, `docs/USER-FEEDBACK-GUIDE.md`,
  `docs/HUMAN-EVAL-GUIDE.md`, `eval/results/latest.md`, `eval/results/semantic.md`).
