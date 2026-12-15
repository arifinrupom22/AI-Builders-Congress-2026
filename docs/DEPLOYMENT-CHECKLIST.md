# LearnSphere AI — Deployment Checklist

Use this checklist before and after deploying. Nothing in this file was run
against production as part of the audit; production verification requires the
owner's approval and credentials.

## 1. Render service configuration (verified from `render.yaml`)

| Setting | Expected value |
|---|---|
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm run start --workspace server` |
| Health check path | `/api/health` |
| Runtime / plan | Node, `0.5c-512mb`, region `singapore` |
| Persistent disk | 1 GB mounted at `/var/data` |
| `NODE_ENV` | `production` |
| `LEARNSPHERE_DATA_DIR` | `/var/data/learnsphere` |
| `AUTH_MODE` | `required` |
| `CORS_ALLOWED_ORIGINS` | optional; needed only for another browser origin |

`--include=dev` is required because `NODE_ENV=production` makes `npm ci` omit
Vite (a devDependency) otherwise. The server serves `web/dist`; confirm the
build output exists before the process starts.

## 2. Required and recommended environment variables

Secrets must be set in Render's environment dashboard, never committed.

Required for a public deployment:
- `AUTH_MODE=required`
- `LEARNSPHERE_DATA_DIR=/var/data/learnsphere`
- Firebase client configuration for the web build (public values; see `.env.example`)
- `FIREBASE_PROJECT_ID` (and service-account credentials if server-side token
  verification uses them) — check `server/src/auth/firebase.js` and config.

Required for Supabase-backed storage:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only; never in `VITE_*`)
- Storage bucket `materials` (private)

AI provider (optional; demo fallback works without it):
- `LEARNSPHERE_AI_PROVIDER` (e.g. `groq`, `gemini`)
- `LEARNSPHERE_AI_API_KEY`
- optional fallback keys / models as documented in README.

Entitlements (optional, server-only):
- `LEARNSPHERE_DEFAULT_PLAN=free`
- `LEARNSPHERE_PLAN_ASSIGNMENTS` (e.g. `uid:student_plus,uid2:institution`)
- `FREE_MONTHLY_AI_QUESTIONS`, `PLUS_MONTHLY_AI_QUESTIONS`,
  `INSTITUTION_MONTHLY_AI_QUESTIONS`
- `FREE_MAX_DOCUMENTS`, `PLUS_MAX_DOCUMENTS`, `INSTITUTION_MAX_DOCUMENTS`

## 3. Pre-deploy local checks (run in repository root)

```bash
npm test --workspace server
npm test --workspace web
npm run test:eval
npm run build --workspace web
npm audit --omit=dev
node eval/run.mjs
```

All must exit 0. Confirm `eval/results/latest.md` is current. Do not push or
deploy until these pass and the owner approves.

## 4. Production configuration checks (after approval)

1. `/api/health` returns HTTP 200 with `status: "ok"`, expected `version`,
   `environment: "production"`, `auth.mode: "required"`.
2. Readiness probe (see `system.js` `/health/ready` or README) returns 200;
   storage reachable.
3. `/api/config` shows `auth.mode: "required"`, correct AI provider/mode, and
   **no secrets**. Verify keys are absent from the response.
4. `ai.configured` matches the provider keys set; if false, the UI correctly
   reports demo mode rather than claiming live AI.
5. Upload a small text file with a test account: succeeds and passage count
   updates. Upload as a second account: cannot read the first account's files
   or materials (ownership check).
6. Chat question with a test account returns an answer with citations and
   `generationMode` labelled honestly (`live`, `demo`, or fallback separately).
7. Check `GET /api/entitlements` for a signed-in account returns the Free plan,
   current usage and `billingImplemented: false`.
8. Confirm Render service is running the new commit (build log shows the new
   build; `/api/health` version matches).
9. Check bucket limit: migration sets `materials` `file_size_limit` to 20 MB
   while the app supports 50 MB when memory allows. The UI/API reports the
   effective cap (`config.upload.maxBytes` / `uploadLimitedByStorage`). Change
   the bucket limit only with owner approval.

## 4b. Supabase migrations for shared state

Apply `supabase/migrations/0003_shared_rate_limit.sql` and
`supabase/migrations/0004_shared_jobs.sql` before running more than one
instance. `0002` adds `rate_limit_windows` and the atomic `consume_rate_limit`
RPC; `0003` adds the atomic `claim_next_job` RPC (`FOR UPDATE SKIP LOCKED`).
Both are additive, service-role-only and do not change existing tables, grants,
RLS or policies. After deploy, confirm logs do **not** say "Shared rate limiter
unavailable" or "Shared job claim RPC unavailable".

Local proof before production: `npm run verify:two-instance` starts two real
app processes against a fake Supabase REST server and checks the shared limit,
shared upload visibility and single-claim job completion. It is local
integration evidence, not production verification.

Read-only production probe (requires `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` in the environment or repo-root `.env`):

```bash
npm run verify:production -- --url https://your-deployed-app.example
```

It checks the 0002 table and both RPC functions with invalid-argument probes
(no writes), and checks `/api/health` and `/api/config` (`auth.mode=required`,
no service key in the response). Then run
`supabase/checks/production_readonly_checks.sql` for RLS, grants, function
attributes and job counts, and record the output in the deployment log.

Background jobs use the existing `records` collection (`collection = 'jobs'`),
so no new table is needed. Smoke-test async reprocessing with
`POST /api/materials/:id/reprocess` body `{"async": true}` and poll
`GET /api/jobs/:id` until `done`.

## 5. Supabase security checks (read-only, production)

Run `supabase/checks/production_readonly_checks.sql` in the Supabase SQL editor
or via a read-only role. It runs SELECT-only checks and changes nothing:

- RLS enabled on every learner-data table;
- no anon/authenticated table grants that bypass RLS;
- policies inspectable (expected deny-by-default with server-side service role);
- `profiles` view `security_invoker` setting;
- `materials` bucket private and per-object size limit;
- storage policies;
- collection row counts and orphan passages;
- expected indexes present.

Record the output with date and project ref in the deployment log. The local
tests `server/test/supabase.security.test.js` only verify the migration files
statically; they do **not** prove the production database state.

## 6. Post-deploy smoke test

- Landing and login pages load over HTTPS; no mixed content.
- Sign in, upload material, ask a cited question, generate a quiz, reload.
- Mobile width 390px: navigation drawer opens and closes with Escape; no
  horizontal scroll.
- Skip link moves focus to main content without changing route.
- Error states: API down shows a clear retry message, not a fake success.
- Export and delete account actions work in a test account only.

## 7. Rollback

Render keeps previous deploys: redeploy the last known good commit, or revert
the deploy in the Render dashboard. Data migrations, if any, need their own
rollback note before running.

## 8. Manual approvals required

- Push commits to GitHub.
- Deploy / redeploy on Render.
- Run the read-only SQL checks against production Supabase.
- Change the `materials` bucket file size limit or any production grant/RLS.
- Run a full live-provider evaluation (may consume free-tier quota).
