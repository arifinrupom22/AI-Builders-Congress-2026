# Billing Option (future — NOT implemented)

Status: **documented option only. No billing provider, checkout, webhook,
subscription table, invoice, price, or payment UI is implemented.** Plans stay
admin-assigned through `LEARNSPHERE_PLAN_ASSIGNMENTS`; `billingEnabled` and
`billingImplemented` remain `false` in the API and Settings page.

This page records the option chosen for a future implementation so the team
does not start from zero after the pilot.

## Recommended first option: Paddle as merchant of record (international)

Checked on 2026-12-15 against current public sources:

- Paddle's supported-countries page lists **Bangladesh (BD)** for checkout
  (priced in USD, tax inclusive): <https://developer.paddle.com/concepts/sell/supported-countries-locales>.
- Paddle works as a merchant of record, so it handles checkout, sales tax/VAT
  and invoices on behalf of a Bangladeshi software seller, subject to seller
  verification and software-only review: <https://www.paddle.com/billing>.
- List pricing reported for Paddle's pay-as-you-go plan is **5% + $0.50 per
  checkout transaction** (verify current pricing before relying on it):
  <https://eazybizee.com/saas-payment-gateway-bangladesh/>.
- Stripe is not directly available to businesses registered in Bangladesh; a
  foreign entity would be needed. Do not plan around direct Stripe onboarding
  from Bangladesh without verifying the business setup.
- Lemon Squeezy closed new seller sign-ups in November 2026 and, per current
  reports, stops processing transactions on 31 March 2027. Do not pick it as a
  new integration target: <https://eazybizee.com/saas-payment-gateway-bangladesh/>.

## Second track (local BDT payments): local gateways

Many pilot students will not have an international card. For BDT payments,
evaluate a Bangladesh payment gateway such as **SSLCOMMERZ, aamarPay or
ShurjoPay** when the team has a registered business and merchant account.
These are payment processors for local cards/mobile financial services, not
merchants of record, so tax and refund handling stay with the team. They would
be a separate checkout adapter behind the same subscription state, not a
replacement for the merchant-of-record option.

## Proposed design (not built)

1. **Provider abstraction**: a small `billing` service with one interface
   (`createCheckout`, `verifyWebhook`, `mapProviderStatus`) and two adapters
   later (Paddle for international, local gateway for BDT). No provider SDK is
   called from the browser with a secret key.
2. **Server-owned subscription state**: add a `subscriptions` collection/table
   keyed by verified account id, storing provider id, customer/subscription id,
   product/price id, status, current period end, cancel/grace flags and
   processed webhook event ids. Plan resolution reads this row before falling
   back to admin assignment.
3. **Checkout**: signed-in account opens a checkout link/session; the success
   URL only says "pending confirmation". The plan changes only after a verified
   webhook arrives, never from a client redirect or query parameter.
4. **Webhooks**: verify provider signature, store event id for idempotency,
   handle `subscription.created/updated/canceled`, payment failure, refund and
   grace-period end. Reject stale/invalid signatures. Log event ids, not
   payment details.
5. **Plan mapping**: product/price ids map to existing plan ids
   (`student_plus`, `institution`) and limits in
   `server/src/entitlements/index.js`. Do not hide existing Free features
   retroactively; paid plans add higher quota/document limits and later
   institution features.
6. **Account page**: show plan, renewal date, payment status and a billing
   portal link (provider-hosted). No fake "Upgrade" state before this exists.
7. **Dedicated usage table before charging**: the current `usage` and `jobs`
   rows live in the generic `records` JSONB collection. Before real payments,
   move usage and subscription state to SQL tables with constraints and atomic
   increments/row locks, then verify with concurrency tests.
8. **Pricing decision needs pilot evidence**: collect real willingness-to-pay
   answers from `docs/USER-FEEDBACK-GUIDE.md` and `npm run feedback:export`
   before setting a price. No price is claimed or committed here.

## Future environment variables (not parsed or used today)

```text
BILLING_PROVIDER=paddle            # future; not read by config.js today
PADDLE_API_KEY=
PADDLE_WEBHOOK_SECRET=
PADDLE_PRICE_STUDENT_PLUS=
PADDLE_PRICE_INSTITUTION=
BILLING_PORTAL_URL=
```

Keep secrets server-side only (never `VITE_*`), add them to Render after
approval, and never log webhook payload secrets or payment details.

## Pre-implementation checklist

- [ ] Verify Paddle seller approval for a Bangladesh-registered team and
      confirm current fees, payout currency and tax handling.
- [ ] Confirm local business registration and gateway onboarding if BDT
      payments are needed.
- [ ] Add `subscriptions` SQL migration with RLS, deny client roles, service
      role only, and read-only production checks.
- [ ] Webhook signature verification and replay/idempotency tests.
- [ ] Cancellation/refund/grace-period behaviour documented and tested.
- [ ] Legal pages: terms, refund policy, privacy policy.
- [ ] Move usage/jobs to dedicated SQL tables and re-run two-instance tests.

Until every box is done, keep the UI text "Billing and paid plans are not
implemented in this build" and keep `billingEnabled: false`.
