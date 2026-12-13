# Phase 1 audit — security and reliability

Date: 2026-12-12. Scope: the existing repository at the project root. This audit
records what was inspected, what was already correct, what was changed, and what
remains unverified.

## How the audit was done

- Read `README.md`, both `package.json` files, `.env.example`, `.gitignore`,
  `render.yaml`, `supabase/migrations/0001_init.sql`.
- Read the request path: `server/src/app.js`, `config.js`, `errors.js`,
  `logger.js`, `middleware/*`, `routes/auth.js`, `routes/materials.js`,
  `storage/store.js`, `storage/supabase.js`, `documents/ingest.js`,
  `documents/extract.js`, `ai/provider.js`, `ai/grounding.js`, `ai/prompts.js`.
- Ran the existing suite before changing anything: **422 server tests and 16 web
  tests passed**.

## What was already correct

| Area | Finding |
| --- | --- |
| Secrets in the repository | `.env` is git-ignored and is not tracked (`git ls-files` has no `.env`, no log, no `server/data`). `.env.example` holds blank values only. |
| Keys in the browser | The AI key is server-side only. `config.publicConfig()` whitelists fields; a test scans `web/dist` for the configured key. |
| Authentication | Server-verified identity. Firebase ID tokens verified with pinned RS256, or a session token whose SHA-256 hash is the only stored form. `local` mode says out loud that it is not authentication. |
| Authorization | Every store query filters by the server-derived learner id. A foreign id answers 404. |
| CSRF | Cookie sessions need a session-bound `X-CSRF-Token`. Bearer requests are exempt because they carry no ambient credential. |
| CORS | Explicit allowlist, never a wildcard; same-origin is not checked against it. |
| Uploads | In-memory multipart, one file, byte ceiling, extension and MIME allowlist, container magic bytes for Office formats, UUID file names, no client path on disk. |
| Prompt injection in documents | Retrieved passages are labelled untrusted data; an injection screen flags instruction-like text and the student is told. |
| AI provider failure | Primary plus three fallback slots, timeouts, limited retries, deterministic local teacher when every provider fails. |
| Rate limiting | Per-IP and per-account dimensions. Credential routes have their own tighter limits. |
| Data store | Supabase RLS is enabled on both tables; client roles are revoked; the service-role key is server-side only. JSON writes are atomic (temp file + rename). |
| Logging | Structured JSON, redacts secret-shaped strings, never logs question or document text. |
| Errors | Uniform error body with a request id; no stack traces or filesystem paths reach the client. |

## Gaps found and fixed in this phase

1. **No readiness probe.** `/api/health` reports `ok` while the process is alive,
   even when the data store cannot answer. Added `GET /api/ready`: it probes the
   store and the retrieval index, sends 503 with `not_ready` when either fails,
   and stays public so an external checker can reach it.
2. **No HSTS.** Added `Strict-Transport-Security` for connections that really
   arrived over HTTPS (direct TLS, or a proxy that reports `https`).
3. **PDF type not checked against its bytes.** A renamed file was stored and
   later reported as an extraction failure. A file named `.pdf` must now carry
   the `%PDF-` header in its first 1024 bytes, or it is refused with 415 before
   it enters the library.
4. **Hot list query had no covering index.** Added
   `supabase/migrations/0002_performance.sql` (additive, safe to re-run).

## Remaining risks and what is not verified

- **Supabase state was not re-checked against the live project** in this session.
  Applying `0001`/`0002` and confirming RLS and grants is a deployment step.
- **Rate limiting is per process.** One instance is exact; several instances are
  only indicative. Moving it to shared storage is still open.
- **No email provider is bundled.** Password reset is complete and tested, but
  production needs a delivery integration; Firebase sends its own mail.
- **No OCR.** Scanned PDFs are stored, marked OCR needed and not indexed.
- **The `.env` values were not read or printed**, so key rotation status cannot be
  stated. If a key was ever committed or shared, rotate it at the provider.
- **No load test was run.** Latency under real traffic is unknown.

## Result

Phase 1 code changes are covered by `server/test/hardening.test.js`. The full
suite result is in the final report.
