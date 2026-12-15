# LearnSphere AI — Scalability Plan

No scaling limit or current utilisation below is invented. The thresholds in
section 4 are proposed operational triggers, not measured current values.

## 1. Current architecture (single instance)

- Express 5 API serves the built React SPA and API on one Node process.
- Storage: local JSON collections on a persistent disk by default, or Supabase
  PostgreSQL + private Storage when configured.
- Retrieval: BM25 runs in-process over stored passages; optional semantic
  retrieval via a provider embedding helper.
- Rate limiting: shared PostgreSQL fixed-window RPC when Supabase is configured
  (`supabase/migrations/0003_shared_rate_limit.sql`, called from
  `server/src/middleware/sharedRateLimit.js`), with the in-memory `Map` fallback
  in `server/src/middleware/context.js`. Missing/failed RPC logs one warning and
  falls back per instance, so apply the migration before running multiple
  instances.
- Document processing: parsing, OCR where enabled, and embedding calls happen
  synchronously inside the upload request. Small text uploads are fast; large
  scanned PDFs can occupy a request for a long time.
- Provider handling: timeout, cooldown and fallback chain in provider/teacher
  code; provider state is in memory.
- Background jobs: database-backed `jobs` collection + in-process worker
  (`server/src/jobs/queue.js`) handles async `reprocess_material` jobs
  (`POST /api/materials/:id/reprocess` with `{async:true}`), with attempts,
  retries, stale-job recovery and learner-scoped `/api/jobs` routes. Uploads and
  AI generation still run synchronously; moving large uploads into the queue is
  the next planned step.
- Entitlements: server-side monthly quota stored in a `usage` ledger row per
  learner per UTC month (older sessions seed a missing month); default Free
  limits match current global limits. The ledger row is generic JSON, so the
  Supabase `records` table stores it without a schema migration; a dedicated
  SQL table with constraints is a Stage 2 cleanup.
- Logging: structured request logs with request id and learner id; no secrets.

## 2. What breaks with multiple instances

| State | Current location | Multi-instance effect | Migration |
|---|---|---|---|
| Rate-limit windows | process memory | each instance allows its own quota | PostgreSQL counter table or shared middleware store |
| Provider cooldown | process memory | each instance may retry a rate-limited provider | shared cache/table (only when multiple instances exist) |
| Local JSON data | instance disk | instances see different data | configure Supabase PostgreSQL + Storage |
| Uploaded files / passages | local disk or Supabase Storage | must be shared | Supabase Storage is already supported |
| Background work | none | long requests tie up instances | database-backed job table + worker |
| Chat sessions | storage collection | safe if using shared database | already shared via Supabase |
| Monthly usage ledger | storage collection | safe if shared database; read-modify-write depends on collection update serialisation | already shared via Supabase; verify row-level locking before high concurrency |

There is no need to introduce Redis or a job framework today; a PostgreSQL
table is sufficient for the first multi-instance step.

## 3. Async processing plan (when justified)

Implement a lightweight database-backed job table with: owner learner id,
material id, job type, status (`queued`, `running`, `done`, `failed`), attempts,
last error, timestamps. Uploads of small text stay synchronous; large PDFs, OCR
and re-indexing enqueue a job and the materials page polls status. Idempotency:
one active job per material and stage; ownership checked on each job read/write.
Cleanup: delete job rows on material/account deletion and expire finished jobs.

## 4. Proposed scaling stages and triggers

These are suggested trigger thresholds for planning; measure actual latency,
error rate, memory and database utilisation before acting.

**Stage 1 — Current single instance (now).**
- Persistent disk (or Supabase), one API instance, in-memory rate limiting.
- Stay here while: p95 API latency is acceptable during peak study hours,
  memory stays within the instance plan, OCR jobs do not block most requests,
  and only one instance runs.

**Stage 2 — Shared state for growing student base.**
Trigger (proposed): need for more than one instance, recurring rate-limit
inconsistencies, or upload/OCR requests causing visible latency for other
users.
Actions: Supabase PostgreSQL + Storage for all state, PostgreSQL rate-limit
counters, database-backed ingestion jobs, background worker on the same
service or a small worker service, dedicated usage ledger table with row
constraints and atomic increment.

**Stage 3 — Institutional / multi-instance platform.**
Trigger (proposed): sustained multi-instance load, institution pilots requiring
isolation/cohort features, or measured AI cost requiring per-plan budgeting.
Actions: horizontal API instances behind a load balancer, shared queue with
multiple workers, read replicas/caching if database utilisation demands,
institution role and cohort tables, billing webhooks, observability dashboards.

## 5. Storage and database hygiene

- Existing indexes and read-only checks are in
  `supabase/checks/production_readonly_checks.sql`; run them after migration.
- Uploaded originals and passages are deleted when a material or account is
  deleted; verify counts with the orphan-passage check.
- Supabase bucket `materials` currently has a 20 MB per-object limit in the
  migration while the app supports up to 50 MB where memory permits. Align the
  bucket limit (with owner approval) or keep the smaller limit communicated in
  the UI.
- List endpoints already cap results by limit; keep pagination in mind for
  institution-scale data.

## 6. Token and AI cost controls (implemented where noted)

- Retrieval sends only top-K passages (default 4) with bounded context size.
- Conversation history is limited to the last few turns, each truncated, with a
  per-session message cap.
- Answer length and mode options are bounded.
- Provider timeouts and cooldown avoid hammering a rate-limited free tier.
- Monthly question quota is server-enforced per plan (implemented); default
  Free limits equal current product behaviour.
- Embeddings are cached per passage/material where the retrieval service
  implements caching; avoid re-embedding unchanged chunks.
- Not implemented: shared cross-instance cache, prompt token accounting, or
  measured token-per-request telemetry. Add measurement before optimizing
  further.
