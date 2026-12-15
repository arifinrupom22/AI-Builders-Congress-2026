# LearnSphere AI — Monetization Strategy and Entitlement Architecture

## Current status (important)

**Billing is not implemented.** No payment gateway, subscription checkout,
invoice, subscription badge or fake payment state exists in this build. The
product currently runs every account on the Free plan with all existing
features enabled. Paid plans are a design and a server-side entitlement
foundation only.

## Plans

Plan definitions live in `server/src/entitlements/index.js`.

| Plan | Monthly AI Teacher questions (default) | Max documents (default) | Features | Availability |
|---|---:|---:|---|---|
| Free | 500 | existing `MAX_DOCUMENTS` (50) | all current features | active default |
| Student Plus (pilot) | 3000 | 200 | all current features | admin-assigned only |
| Institution (pilot) | 20000 | 1000 | all current features | admin-assigned only |

Defaults are deliberately generous so the Free plan does not remove any
existing capability. Prices are **not** set here because no billing system
exists and no revenue has been tested.

## Server-side enforcement (implemented)

- **Monthly question quota**: `assertQuestionQuota` runs before an AI Teacher
  session is created. When the quota is reached the API returns HTTP 429 with
  code `plan_quota_exceeded` and details `{ plan, period, limit, used, resetAt,
  upgrade }`. The request writes no session or message.
- **Document limit**: ingestion checks the plan's `maxDocuments` instead of a
  single global constant. `/api/materials/meta/options` reports the caller's
  plan limit.
- **Usage accounting**: monthly AI questions are counted in a server-side
  ledger row per learner per UTC calendar month (`usage` collection), so
  deleting a conversation cannot reset the quota. The ledger is included in
  account export and removed on account deletion. On the first question of a
  month with no ledger row yet, stored chat sessions seed the count so older
  questions are not lost. Clients cannot change usage through a header.
- **Entitlement endpoint**: `GET /api/entitlements` returns the caller's plan,
  feature flags, usage, remaining quota, reset timestamp and billing status.
  It never returns another learner's assignment. It returns `plan: null` when
  the caller is not scoped.
- **Admin configuration**: environment variables only:
  `LEARNSPHERE_DEFAULT_PLAN=free|student_plus|institution`,
  `LEARNSPHERE_PLAN_ASSIGNMENTS=learnerId:student_plus,teacherId:institution`,
  `FREE_MONTHLY_AI_QUESTIONS`, `PLUS_MONTHLY_AI_QUESTIONS`,
  `INSTITUTION_MONTHLY_AI_QUESTIONS`, `FREE_MAX_DOCUMENTS`,
  `PLUS_MAX_DOCUMENTS`, `INSTITUTION_MAX_DOCUMENTS`.
  Assignments are validated against the plan ids; unknown entries are ignored.

## Upgrade messaging (honest)

- Settings shows the plan, monthly question usage, remaining count, reset date
  and document usage from the server response.
- At 80% usage the UI shows a warning; at 100% it shows the reset date.
- The UI states plainly that billing and paid plans are not available and that
  pilot plans are assigned by the administrator. There is no fake upgrade
  button and no fake payment success state.

## Planned monetization path (not built)

A concrete future billing option is documented in `docs/BILLING-OPTION.md`:
Paddle as merchant of record first (Bangladesh is on Paddle's supported-country
list; Stripe is not directly available for Bangladesh-registered businesses;
Lemon Squeezy is closing), plus local BDT gateways (SSLCOMMERZ / aamarPay /
ShurjoPay) as a later second track. That document is design only — no provider
is integrated, no keys are read and no prices are set.

1. Validate willingness to pay with manual institution and coaching-centre
   pilots using admin-assigned plans.
2. Add a real billing provider, webhook handling, and server-owned subscription
   state; map provider products to plan ids (see `docs/BILLING-OPTION.md`).
3. Audit/report on the existing monthly usage ledger rows (they already survive
   conversation deletion and are exported/deleted with the account); move the
   ledger to a dedicated SQL table with row-level constraints when billing is
   added.
4. Introduce paid-only capabilities only when they actually exist (for example
   institution cohort dashboards); do not gate existing features retroactively
   without a clear free tier.

## Cost controls

Monthly question quotas, upload limits, per-IP and per-route rate limits, and
the provider fallback chain limit unexpected AI usage. Actual paid-provider
cost per active learner has not been measured and must not be presented as
measured.
