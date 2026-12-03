# FestMatch CRM / implementation plan

This branch translates festmatch_crm_kanban.html into the existing Next.js application. It is a draft, not a production deployment.

## Entry points
- /admin/crm : private operations console. Existing platform-admin RPC plus existing admin role guard. Never place customer records under public /developer.
- /admin : existing website management remains unchanged; add CRM navigation after review.
- /contact (planned): no-login organizer inquiry form -> validated server endpoint -> crm_leads -> internal notification. No anonymous table reads or direct anonymous insert. Before enabling public submission add CAPTCHA, rate limit, server-only scoped writer, consent, deduplication and retention rules.
- Vendor SaaS: retain existing screens; after confirming an opportunity, staff creates a draft event referencing its opportunity. Explicit publish; sync existing applications and confirmed vendors with child contracts. Verify current event/application IDs and authorization before adding FKs or changing existing policies.

## Data flow
lead -> account + opportunity (atomic conversion, unique lead_id); opportunities are event-level sales pipeline, not legal contracts. Contract is organizer-level event agreement. Child contract is one vendor / one event agreement. Keep actual contracting party and payer explicit.
Contract -> invoice(s) -> payment/refund entries. Exactly one contract reference per invoice. Use JPY integers, basis points for rate, immutable issued amount and tax snapshot. Parent and child billing must use mutually exclusive obligations for the same service; mixed only for separately agreed services. Statuses of contracts, invoices and payments are independent. No charge or contract creation automatically from drag/drop.
The schema-review.sql is deliberately outside migration directories and must not be applied before test review. Stage changes and audit logs are atomic. All finance writes remain disabled until a reviewed server transaction exists.

## Screens and acceptance
1. Kanban default, drag/drop and select stage, search, columns with sum of estimated commission, details and next-action dates, activity log. Lost excluded from pipeline totals. Concurrent stage change fails safely.
2. Accounts and leads: reusable organization record, manual inquiry registration, conversion transaction and duplicate handling (next phase). 
3. Contract workspace: parent/child drilldown, independent signed/fulfilled/cancelled states, explicit counterparty and agreed amount. No double counting at parent totals.
4. Invoice workspace: per-contract draft preview, approved invoice issue; allocate obligation under row lock, reject cumulative overbilling, freeze tax/recipient/amount, prevent duplicate request. PDF and hosted invoice use the same Stripe Invoicing object when Stripe is selected. Bank transfer uses a separate PDF and manual verified reconciliation.
5. Stripe: dedicated server-only test-mode key first, Customer mapping, draft invoice/item/finalize via stable idempotency keys, store invoice ID and hosted URL. Webhook verifies raw body signature, expected account/mode/currency/amount and invoice mapping, processes unique event ID transactionally, reconciles refunds and out-of-order events. Never mark paid from browser redirect. Existing /api/stripe/invoice and /api/stripe/checkout are retired in proxy; do not reactivate or reuse blindly. No funds held for organizers in phase one.
6. Sales: separate GMV, recognized commission revenue (policy to confirm), invoices, collections/refunds, outstanding, Stripe fees, MRR. Sum actual payment ledger rather than browser state; period filters, JPY/JST. Drafts not revenue.

## Release gates
- Review and test schema in isolated DB (authenticated non-admin/vendor/organizer and anon cannot read/write any CRM tables; admin can; finance tables cannot be mutated through browser).
- Validate existing is_platform_admin function, profile FK types and grants in staging. Generate migration with CLI only after checks. Never apply candidate automatically.
- Build/lint/test and browser-check drag/drop, keyboard stage select, concurrency, activity logs, reload persistence, failures, mobile, no customer data leakage.
- Decide actual contracting parties, payer, tax treatment, billing timing, issuer details and revenue recognition. Implement invoice/Stripe test flow with duplicate/partial/refund tests before enabling live mode.
- Staged rollout: first internal CRM, then public form, then existing recruitment linkage, then contracts/invoicing/Stripe test, then finance. No changes to public organizer/vendor flows before validation.
