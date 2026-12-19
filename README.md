# Ordra API

Backend API for Ordra, a multi-tenant ERP designed for multiple markets.

## Current Scope

This is the first backend foundation. It includes:

- NestJS application shell.
- PostgreSQL Prisma schema.
- Tenant, branch and warehouse foundation.
- Tenant provisioning with first admin, branch, warehouse, admin role and permissions.
- Tenant health summary for tenant-admin operational visibility.
- Tenant usage summary for tenant-admin adoption, workload and storage visibility.
- Background jobs console for tenant-admin operational troubleshooting.
- Platform billing foundation for subscription and platform invoice visibility.
- Support access grant foundation for time-bound, tenant-approved support sessions.
- Retention policy foundation for tenant-owned retention settings without cleanup execution.
- Tenant data export request foundation backed by queued export jobs.
- Opaque bearer sessions stored in PostgreSQL.
- User membership, branch/warehouse scope and RBAC foundation.
- Master data foundation for units, product categories, products, customers and suppliers.
- Commercial and finance setup data for chart accounts, tax codes, bank accounts and price lists.
- Inventory foundation for stock balances, movement history, availability and opening/adjustment postings.
- Stock reservation and release workflow with transactional reserved quantity updates.
- Warehouse transfer workflow for requested, dispatched and received stock movements.
- Quarantine/hold workflow for stock inspection or issue resolution.
- Stock count workflow for snapshotting warehouse quantities, recording physical counts and posting variances.
- Sales order foundation for draft orders, line totals, submission and cancellation.
- Sales order approval decisions with append-only approval event history.
- Sales order stock reservation for approved orders with shortage detection.
- Sales dispatch posting for reserved orders with dispatch documents and stock movement history.
- Draft invoice generation from posted dispatches with duplicate-dispatch protection.
- Customer return request foundation against posted dispatch lines with duplicate-quantity protection.
- Customer return receiving and inspection with restock/quarantine stock movement history.
- Draft credit note generation from inspected customer returns with duplicate-return credit protection.
- Customer payment recording with invoice outstanding-balance settlement.
- Sales reporting read models for control summary, receivables aging and fulfilment exceptions.
- Purchase order foundation for supplier orders, draft updates, submission and cancellation.
- Purchase order approval decisions with append-only approval event history.
- Purchase goods receipt posting with stock balance updates and movement history.
- Draft supplier bill generation from posted goods receipts without additional stock movement.
- Supplier bill posting from draft to posted payable state with audit history.
- Supplier payment recording against posted supplier bills with outstanding-balance settlement.
- Purchasing reporting read models for control summary, payables aging and purchasing exceptions.
- Finance foundation for accounting periods, manual journals and balanced journal posting.
- Finance reporting read models for trial balance and account ledger inspection.
- Manual journal reversal with linked offsetting journals.
- Bank statement reconciliation foundation for matching statement lines to customer and supplier payments.
- Document render foundation with queued background job tracking for operational PDFs and files.
- Document template foundation for tenant-owned printable document layouts and defaults.
- Email dispatch foundation with queued background job tracking for provider delivery.
- Export job foundation with queued background job tracking for report and record exports.
- Notification centre foundation for approval prompts, job updates and operational alerts.
- Notification preference foundation for per-user in-app and email channel choices.
- Saved report definition foundation for reusable report views and future schedules.
- Report snapshot foundation with queued background job tracking for generated report outputs.
- Invoice posting to balanced receivables, revenue and tax journals.
- Customer payment posting to balanced cash/bank and receivables journals.
- Customer credit note posting to balanced sales returns, tax and receivables journals.
- Supplier bill posting to balanced purchases, input VAT and payables journals.
- Supplier payment posting to balanced payables and cash/bank journals.
- Audit event foundation.
- Idempotency key foundation.
- Health endpoint at `GET /api/health`.
- Local PostgreSQL and Redis Docker Compose services.
- Initial SQL migration at `prisma/migrations/20261002070000_initial_foundation`.

## Setup

```bash
npm install
copy .env.example .env
docker compose up -d
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
npm run start:dev
```

For an invite-only cloud test, follow [LIVE_DEPLOYMENT.md](LIVE_DEPLOYMENT.md).

## Early API Surface

- `POST /api/tenants/provision` provisions an approved tenant with its first admin and invited-beta access; production requires the private `x-ordra-provisioning-token` header.
- `POST /api/auth/login` signs in an active tenant member.
- `GET /api/auth/me` returns the current bearer-session context.
- `POST /api/auth/logout` revokes the current session.
- `GET /api/tenants/current/structure` returns current tenant branches and warehouses.
- `GET /api/tenants/current/health-summary` returns tenant operational health counters.
- `POST /api/tenants/current/branches` creates a branch.
- `POST /api/tenants/current/warehouses` creates a warehouse.
- `GET /api/access/permissions` lists permissions.
- `GET /api/access/roles` lists roles.
- `POST /api/access/roles` creates a role.
- `POST /api/access/roles/:roleId/permissions` grants a permission.
- `GET /api/identity/members` lists tenant members.
- `POST /api/identity/members` invites a tenant member.
- `PATCH /api/identity/members/:membershipId/activate` activates a member.
- `POST /api/identity/members/:membershipId/roles` assigns a role.
- `GET /api/master-data/units` lists units of measure.
- `POST /api/master-data/units` creates a unit of measure.
- `GET /api/master-data/product-categories` lists product categories.
- `POST /api/master-data/product-categories` creates a product category.
- `GET /api/master-data/products` lists products.
- `POST /api/master-data/products` creates a product.
- `GET /api/master-data/customers` lists customers.
- `POST /api/master-data/customers` creates a customer.
- `GET /api/master-data/suppliers` lists suppliers.
- `POST /api/master-data/suppliers` creates a supplier.
- `GET /api/master-data/chart-accounts` lists chart accounts.
- `POST /api/master-data/chart-accounts` creates a chart account.
- `GET /api/master-data/tax-codes` lists tax codes.
- `POST /api/master-data/tax-codes` creates a tax code.
- `GET /api/master-data/bank-accounts` lists bank accounts.
- `POST /api/master-data/bank-accounts` creates a bank account.
- `GET /api/master-data/price-lists` lists price lists and items.
- `POST /api/master-data/price-lists` creates a price list.
- `POST /api/master-data/price-lists/:priceListId/items` creates a price list item.
- `GET /api/inventory/availability` lists stock balances with available quantity.
- `GET /api/inventory/products/:productId/stock-card` lists product stock movements.
- `POST /api/inventory/adjustments` posts an opening stock or adjustment movement.
- `GET /api/inventory/reservations` lists stock reservations.
- `POST /api/inventory/reservations` reserves available stock.
- `POST /api/inventory/reservations/:reservationId/release` releases reserved stock.
- `GET /api/inventory/transfers` lists warehouse transfers.
- `POST /api/inventory/transfers` creates a warehouse transfer.
- `POST /api/inventory/transfers/:transferId/dispatch` dispatches transfer stock from source warehouse.
- `POST /api/inventory/transfers/:transferId/receive` receives transfer stock into destination warehouse.
- `POST /api/inventory/quarantine` moves available stock into quarantine.
- `POST /api/inventory/quarantine/release` releases quarantined stock back to availability.
- `GET /api/inventory/counts` lists stock counts and count lines.
- `POST /api/inventory/counts` creates a stock count from product snapshots in a warehouse.
- `PATCH /api/inventory/counts/:countId/lines/:lineId` records a physical quantity and variance.
- `POST /api/inventory/counts/:countId/submit` submits a completed count for posting.
- `POST /api/inventory/counts/:countId/post` posts stock count variances as adjustment movements.
- `GET /api/sales/orders` lists sales orders with customer, branch, warehouse and lines.
- `GET /api/sales/orders/:orderId` returns a sales order detail.
- `POST /api/sales/orders` creates a draft sales order.
- `PATCH /api/sales/orders/:orderId` updates a draft sales order.
- `POST /api/sales/orders/:orderId/submit` submits a draft order for approval.
- `POST /api/sales/orders/:orderId/cancel` cancels a draft or awaiting-approval order.
- `POST /api/sales/orders/:orderId/approve` approves a pending sales order.
- `POST /api/sales/orders/:orderId/reject` rejects a pending sales order.
- `POST /api/sales/orders/:orderId/return` returns a pending sales order to draft for correction.
- `POST /api/sales/orders/:orderId/reserve` reserves available stock for an approved sales order or marks shortage.
- `POST /api/sales/orders/:orderId/dispatch` posts a dispatch for reserved stock and consumes sales reservations.
- `GET /api/sales/invoices` lists draft and posted sales invoices.
- `GET /api/sales/invoices/:invoiceId` returns a sales invoice detail.
- `POST /api/sales/invoices/:invoiceId/post` posts a draft invoice and creates its receivables journal.
- `POST /api/sales/dispatches/:dispatchId/invoice` generates a draft invoice from a posted dispatch.
- `GET /api/sales/credit-notes` lists customer credit notes.
- `GET /api/sales/credit-notes/:creditNoteId` returns a customer credit note detail.
- `POST /api/sales/credit-notes/:creditNoteId/post` posts a draft customer credit note and creates its receivables reduction journal.
- `GET /api/sales/payments` lists customer payments.
- `GET /api/sales/payments/:paymentId` returns a customer payment detail.
- `POST /api/sales/invoices/:invoiceId/payments` records a customer payment against a posted invoice and creates its receipt journal.
- `GET /api/sales/reports/control-summary` returns sales control totals and operational counts.
- `GET /api/sales/reports/receivables-aging` returns outstanding invoice aging buckets.
- `GET /api/sales/reports/fulfilment-exceptions` returns approval, reservation, dispatch and credit blockers.
- `GET /api/sales/returns` lists sales return requests.
- `GET /api/sales/returns/:returnId` returns a sales return request detail.
- `POST /api/sales/returns/customer` creates a customer return request against posted dispatch lines.
- `POST /api/sales/returns/:returnId/receive` receives customer return lines and classifies them as restocked or quarantined.
- `POST /api/sales/returns/:returnId/credit-note` generates a draft credit note from an inspected customer return.
- `GET /api/purchasing/orders` lists purchase orders with supplier, branch, warehouse and lines.
- `GET /api/purchasing/reports/control-summary` returns purchasing control totals and operational counts.
- `GET /api/purchasing/reports/payables-aging` returns outstanding supplier bill aging buckets.
- `GET /api/purchasing/reports/purchasing-exceptions` returns approval, receiving, billing and overdue payable blockers.
- `GET /api/purchasing/orders/:orderId` returns a purchase order detail.
- `POST /api/purchasing/orders` creates a draft purchase order.
- `PATCH /api/purchasing/orders/:orderId` updates a draft purchase order.
- `POST /api/purchasing/orders/:orderId/submit` submits a draft purchase order for approval.
- `POST /api/purchasing/orders/:orderId/cancel` cancels a draft or awaiting-approval purchase order.
- `POST /api/purchasing/orders/:orderId/approve` approves a pending purchase order.
- `POST /api/purchasing/orders/:orderId/reject` rejects a pending purchase order.
- `POST /api/purchasing/orders/:orderId/return` returns a pending purchase order to draft for correction.
- `POST /api/purchasing/orders/:orderId/receive` posts a goods receipt for an approved purchase order.
- `GET /api/purchasing/supplier-bills` lists supplier bills with supplier, order, receipt and lines.
- `GET /api/purchasing/supplier-bills/:billId` returns a supplier bill detail.
- `GET /api/purchasing/payments` lists supplier payments.
- `GET /api/purchasing/payments/:paymentId` returns a supplier payment detail.
- `POST /api/purchasing/supplier-bills/:billId/post` posts a draft supplier bill and creates its payable journal.
- `POST /api/purchasing/supplier-bills/:billId/payments` records a supplier payment against a posted bill and creates its payment journal.
- `POST /api/purchasing/receipts/:receiptId/bill` generates a draft supplier bill from a posted goods receipt.
- `GET /api/finance/periods` lists accounting periods.
- `POST /api/finance/periods` creates an accounting period.
- `POST /api/finance/periods/:periodId/lock` locks an accounting period when no draft journals remain.
- `GET /api/finance/journals` lists journals with lines.
- `GET /api/finance/journals/:journalId` returns a journal detail.
- `POST /api/finance/journals/manual` creates a balanced draft manual journal.
- `POST /api/finance/journals/:journalId/post` posts a balanced draft journal.
- `POST /api/finance/journals/:journalId/reverse` reverses a posted manual journal with an offsetting posted journal.
- `GET /api/finance/reports/trial-balance` returns posted journal balances by account.
- `GET /api/finance/accounts/:accountId/ledger` returns posted journal movements for one ledger account.
- `GET /api/finance/bank-statements` lists imported bank statements and lines.
- `GET /api/finance/bank-statements/:statementId` returns one bank statement with lines and matches.
- `POST /api/finance/bank-statements` imports a bank statement with line items.
- `GET /api/finance/bank-statements/:statementId/lines/:lineId/suggestions` returns conservative customer/supplier payment match suggestions.
- `POST /api/finance/bank-statements/:statementId/lines/:lineId/matches` accepts a manual match to a customer or supplier payment.
- `POST /api/finance/bank-statements/:statementId/lines/:lineId/matches/:matchId/reverse` reverses an accepted reconciliation match.
- `GET /api/document-renders` lists tenant document render jobs with their background job and file metadata.
- `GET /api/document-renders/templates/list` lists active tenant document templates.
- `POST /api/document-renders/templates` creates a tenant document template.
- `PATCH /api/document-renders/templates/:templateId` updates a tenant document template.
- `POST /api/document-renders/templates/:templateId/archive` archives a tenant document template.
- `GET /api/document-renders/:renderId` returns one tenant document render job.
- `POST /api/document-renders` queues a tenant document render for later worker processing.
- `GET /api/email-dispatches` lists tenant email dispatch jobs.
- `GET /api/email-dispatches/:emailDispatchId` returns one tenant email dispatch job.
- `POST /api/email-dispatches` queues a tenant email dispatch job for later worker processing.
- `GET /api/exports` lists paginated tenant export jobs with their background job and file metadata.
- `GET /api/exports/:exportJobId` returns one tenant export job.
- `POST /api/exports` queues a tenant export job for later worker processing.
- `GET /api/notifications` lists the current user's tenant notifications.
- `GET /api/notifications/unread-count` returns the current user's unread notification count.
- `GET /api/notifications/preferences` lists the current user's notification channel preferences.
- `POST /api/notifications/preferences` creates or updates one current-user notification preference.
- `POST /api/notifications/:notificationId/read` marks one current-user notification as read.
- `POST /api/notifications/read-all` marks all current-user notifications as read.
- `GET /api/operations/jobs` lists tenant background jobs with optional status and type filters.
- `GET /api/operations/jobs/:jobId` returns one tenant background job detail.
- `GET /api/operations/usage-summary` returns tenant usage, workload and storage counters.
- `GET /api/operations/subscription/current` returns the current tenant subscription and plan.
- `GET /api/operations/subscription/invoices` lists tenant platform subscription invoices.
- `POST /api/operations/tenant-export` queues an all-business-records JSON export.
- `GET /api/operations/tenant-export-jobs` lists paginated tenant business-record export jobs for data-export managers.
- `GET /api/operations/support-access/grants` lists tenant-approved support access grants.
- `POST /api/operations/support-access/grants` records a time-bound tenant support access approval.
- `POST /api/operations/support-access/grants/:grantId/revoke` revokes an active support access approval.
- `GET /api/operations/retention-policies` lists tenant retention policy settings.
- `POST /api/operations/retention-policies` creates or updates one tenant retention policy setting.
- `GET /api/reports/saved` lists active saved report definitions.
- `GET /api/reports/saved/:savedReportId` returns one active saved report definition.
- `POST /api/reports/saved` creates a saved report definition.
- `PATCH /api/reports/saved/:savedReportId` updates a saved report definition.
- `POST /api/reports/saved/:savedReportId/archive` archives a saved report definition without deleting history.
- `GET /api/reports/saved/:savedReportId/snapshots` lists snapshots requested from one saved report.
- `POST /api/reports/saved/:savedReportId/snapshots` queues a report snapshot job from one saved report.
- `GET /api/reports/snapshots/:snapshotId` returns one tenant report snapshot job.

Protected endpoints require a session token from `POST /api/auth/login`:

```text
Authorization: Bearer <access token>
```

The bootstrap provisioning endpoint is intentionally open for local setup. Production onboarding should put a platform-admin or invite-controlled gate in front of it.

## Tenant business-record exports

`POST /api/operations/tenant-export` exports the tenant profile and the explicitly reviewed ERP business tables in `src/exports/tenant-records-export.service.ts`. Each table is read in ID order with tenant filtering inside one repeatable-read database transaction. The JSON includes table counts and encodes decimal values as strings. A completed job provides a short-lived download URL through private S3-compatible storage; the worker fails if persistence fails. `includeFiles: true` and nonempty custom `scope` are rejected because those options are not implemented.

This is a portable **business-record extract**, not a database backup or restore package. It excludes authentication, role and permission state, audit and platform records, stored file contents, and restore instructions. Other `/api/exports` types still generate metadata-only manifests. The export has a 512 MB artifact limit and a five-minute snapshot transaction limit; exceeding either fails the job without publishing a partial file. Configure persistent private storage and its lifecycle policy before offering exports. Validate downloaded content in an isolated environment before relying on this path for production data portability.

### Order revision contract

Sales and purchase orders return a numeric version. Draft PATCH requests and
POST requests to submit, cancel, approve, reject or return must include
expectedVersion in the JSON body, for example:

```json
{ "expectedVersion": 2, "decisionNote": "Pricing checked" }
```

Only approval decisions accept decisionNote. Use the version from the document
the user actually reviewed. A missing or invalid version returns HTTP 400; a
stale version returns HTTP 409 without changing the order or decision history.
Reload and review the latest document before retrying. Each successful command
increments version once. Order creation does not require expectedVersion.
Deploy the matching ordra-web client with this API change.

### Posting request keys

The stock, sales, purchasing and finance posting commands marked with
`@RequireIdempotency()` require an `Idempotency-Key` header (16–100 ASCII
letters, digits or hyphens; a UUID is suitable). This includes order review
commands, reservations/releases, dispatches/receipts/returns, document generation
from posted sources, invoice/bill/credit posting, payments, counts, quarantine,
period locking, bank matches/reversals and journal posting/reversal. Draft creation
and ordinary draft edits retain optional-key support.

Missing keys return HTTP 400 with `IDEMPOTENCY_KEY_REQUIRED`. Reuse the same key,
actor, method, URL and original payload after a timeout. A completed response is
replayed; an unresolved request returns HTTP 409 `OUTCOME_UNCONFIRMED`. Changing
the action or actor returns `IDEMPOTENCY_MISMATCH`. Permissions are checked
before replay, and changed location assignments invalidate the fingerprint.
The existing ordra-web mutation recovery client already supplies and preserves
these keys. Other clients must be updated before rollout.

Administrators with `audit.events.read` and all-location access can investigate
`GET /api/idempotency/requests/:key`. Follow the
[posting recovery runbook](docs/posting-recovery.md) for uncertain outcomes.
This read-only endpoint cannot reset or rerun a posting. Apply the additive
`20261120180000_posting_request_details` migration before starting this API.

Protected postings now save the completed response inside the same transaction
as the business changes and audit history. If receipt storage fails, the posting
rolls back; if the commit acknowledgement or HTTP response is lost, an unchanged
retry retrieves the saved result without posting again. All API instances must
run this version for that guarantee. Older unresolved receipts and failures before
the transaction remain blocked under the recovery runbook. No additional schema
migration is required for atomic receipt completion.

### Financial amounts

Money inputs and calculated document totals must fit the current PostgreSQL
integer columns: at most 2,147,483,647 minor units (USD $21,474,836.47). Signed
statement balances and stock cost deltas use the symmetric negative bound.
Out-of-range amounts return validation errors. Exact half-up line rounding and
cumulative split allocation are described in
[money limits and rounding](docs/money-and-rounding.md). This patch does not
widen storage or implement the tax engine.

### US dollars

Ordra accepts US dollars (USD) only. Amounts are stored in integer cents;
12345 means $123.45. Setup, master data, orders, bank statements and subscription
pricing reject other currencies. Market choices are limited to USD profiles.
Historical document snapshots retain the currency originally recorded.

The defaults migration changes new-record defaults only. It never converts
existing amounts. On 21 November 2026, the owner-approved local ordra_dev demo
reset cleared disposable business data and switched the existing ordra-demo
workspace to USD. The login, membership, roles, branches, warehouse and retained
accounting setup were preserved. Products, partners, prices, bank accounts and
business transactions can be created again when needed; no new demo records
were seeded into that workspace. A backup was restored successfully in an
isolated database before deletion, and a reset event records the removed counts.

When demo data is needed again, run `npm run prisma:seed:demo` against a local
development database after applying migrations. The seed uses the existing
`ordra-demo` workspace and `local-demo` plan, with USD amounts. It refuses to
relabel a workspace that still uses another currency. The demo login is
`owner@ordra-demo.test` with password `password123`; running the seed resets
that demo account's password. Never use demo credentials in production.
