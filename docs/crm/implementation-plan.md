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
2. Accounts and leads: reusable organization record, manual inquiry registration and atomic conversion (candidate code added); public inquiry ingestion is still pending. Select an existing account explicitly or create a new one; no automatic merging by name. 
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

## OSS adoption decision / Kanban iteration
Reviewed Atomic CRM DealList and DealCard (MIT), including opening detail while preserving the board. This iteration implements an independent Next.js split-pane interaction, filters for account and due date, closed-stage toggle and tabbed details/activity/contracts; no external code or dependency was copied. Preserve FestMatch's existing authorization and namespaced schema. Consider extracting compatible OSS components after dependency and license review, not installing the full Vite/React Router stack. NextCRM invoice implementation is a reference, not a second auth or ORM stack.
- Manual lead intake and atomic conversion use security-invoker RPC with explicit role check and RLS. A row lock + unique lead reference prevent repeat conversions. Candidate SQL remains outside production migrations.
- Added isolated PGlite regression test to exercise permission restrictions, conversion replay and stage audit with synthetic auth fixtures. Run npm test, lint, build and real staging RLS tests before merging.
- Public website intake, recruitment linkage, contract creation, billing and live payments are deliberately not enabled. 

## PR #38 continuation — 2026-12-03

- Inquiry records now expose the captured phone number, event date, venue and consultation notes, with text/status filters and a link to the converted opportunity.
- Opportunity details can edit the event name/date, venue, units, booth fee, commission and next-action date. The UI accepts percent (up to two decimals); the server validates and stores integer basis points. Creation and editing share the same fields and validation.
- Editing and next-action saves compare the original `updated_at`; stale requests do not overwrite current data. The candidate SQL grants only the editable columns, advances the version monotonically and records changed field names in the same transaction. Identity/association fields remain non-editable.
- Fixed the invalid dollar quoting in `crm_convert_lead`. Expanded isolated DB tests cover existing-account reuse, rollback after audit failure, stale edits, non-admin reads against populated finance tables, actor spoofing and finance write denial. These tests use a synthetic admin predicate, not the production Supabase function.
- Completed opportunities no longer appear as open ToDo work. Renamed the child-contract prop to avoid React's reserved `children` semantics and its lint error.

### Verification and remaining release gates

- Full suite: 80 passed, 1 remote Supabase integration test skipped. CRM tests include SQL execution in PGlite and percent/date/amount validation.
- CRM-scoped ESLint passes. Repository-wide lint still reports two pre-existing render-time `Date.now()` errors in `BoothApplication.tsx` and `BoothManagement.tsx`, plus five unrelated warnings.
- Local webpack compilation and TypeScript checking passed with test-only font responses and placeholder Supabase configuration; full prerendering requires the configured public-event database. No production credentials or font substitutions were committed.
- Managed browser QA is blocked: the preview daemon appends Vite CLI flags (`--host`, `--strictPort`) that Next.js does not accept. No auth bypass or public CRM demo route is included.
- Candidate SQL is still outside migrations and has not been applied to a shared database. Real staging auth/RLS tests and browser persistence/interaction checks remain required before merging or enabling internal CRM writes. Public inquiry ingestion, recruitment linkage, contracts and billing remain subsequent phases.

### Build compatibility

The configured Vercel preview also failed inside Turbopack's Google Font import resolver (`next/font/google queries have exactly one entry`), before type checking. `npm run build` now selects the supported Webpack builder explicitly, which passed local compilation/type checking. This keeps existing fonts, Next.js versions and runtime behavior while avoiding the observed resolver failure. Preview deployment must still pass with its actual environment.

### Existing invoice PDF export — 2026-12-03

- Bank-transfer invoice rows now offer direct PDF download. Initial issuer/bank settings are explicitly saved in this browser's localStorage, scoped to the signed-in administrator ID; they can be deleted from the settings panel. This is not an organization-wide settings store or an archived invoice repository.
- The export uses the recorded recipient, invoice number, issued date, due date, net/tax/total. It does not calculate billable amounts from estimated opportunity commission. Service/event labels come from the current linked records; historical immutable descriptions and issuer snapshots remain part of the later issuance transaction.
- No finance write, issue-status transition, new invoice creation, mail, Stripe or payment call is introduced. Drafts carry a draft label, cancelled/unsupported rows are blocked, and issued rows need an issue date. The independent sample Site always marks its PDFs as specimens.
- A4 Japanese content is rendered locally to a 2x canvas and embedded in a JPEG-backed PDF, without external font/PDF services or new dependencies. Text is rasterized (not selectable/searchable). Overlong content fails with an actionable message rather than downloading clipped output. This is an initial single-summary-line bank-transfer export, not multi-line or multi-tax-rate invoicing.
- TypeScript and CRM ESLint pass; full suite: 85 passed, 1 remote integration test skipped. New tests check recorded amounts, JST dates, draft/sample labeling, invalid totals/dates/settings and cancelled/Stripe rejection. Independent PDF parsing and rendering verified single-page A4 output and Japanese sample layout.

### Organizer-led vendor proposals — 2026-12-03

- `crm_accounts` now explicitly represents organizer accounts in the UI. Opportunities remain the organizer's event-level commercial work. The organizer list shows related opportunities and vendors proposed for those opportunities.
- Added a separate reusable `crm_vendors` master. Numeric IDs start at 10001 and are generated by the database, unique and not editable. Internal UUIDs remain foreign keys. Sequence gaps are normal; IDs are not a count or proof of contiguous registration. This master does not automatically import or merge existing SaaS vendor profiles.
- Added `crm_proposals`, linking one opportunity and one vendor. A vendor can be proposed to multiple organizers/events without duplication of its master. A unique pair prevents duplicate proposal rows; withdrawn entries can be reopened by editing. Links and IDs cannot be changed from the application. Vendor and proposal edits use optimistic versions.
- Proposal fields: optional JPY amount (unknown is NULL, not zero), amount description/unit, inclusive/exclusive/undecided tax basis, organizer proposal status, independent vendor availability, proposal date, response deadline and notes. The requested Salesforce-style “提案” is a related list/object rather than a new pipeline stage. Browse all proposals, search/filter, or use the opportunity's “提案ベンダー” tab.
- Proposal inserts/updates audit into the opportunity's activity history atomically. Admin-only RLS and column grants apply to both new tables. Choosing “採用” never creates a contract, invoice, payment, or modifies the opportunity stage. Vendor contract integration and a frozen proposal-version history remain later work.
- Extended isolated SQL tests cover generated/unmodifiable vendor numbers, reuse across two organizers, duplicate pairs, stale edits, invalid amounts, independent responses, atomic audit rollback, denial for non-admin roles and absence of finance side effects. Suite: 86 passed, 1 remote integration test skipped; TypeScript and CRM ESLint passed.
- Schema remains review-only, outside migrations. No production DB updates or main-branch merge. Existing staging authentication, RLS and persistence release gates remain in effect.
