# Backend completion register

Target: a trading/distribution ERP with verified stock, purchasing, sales, returns,
payments and accounting. Manufacturing, payroll, POS, batch/serial tracking and
consolidation need separate scope decisions.

## Working baseline

- Assessment date: 20 November 2026.
- Starting branch: `dev-branch`.
- Starting commit: `f18f3552dbab918d21f0dd9e247de0fc6f394056`.
- Existing changes in `LIVE_DEPLOYMENT.md`, `src/files/files.service.ts` and
  `src/operations/operations.service.spec.ts` predate this work and must be preserved.
- Initial checks: typecheck/build passed; 143 tests passed, three database tests
  skipped; lint failed with eight errors.
- Code inspection is evidence of implementation, not proof of production readiness.

## Acceptance gates

| ID       | Work package               | Acceptance criteria                                                                                                                                               | Status                                |
| -------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| BASE-01  | Repeatable checks          | Lint, types, build and tests pass; CI applies migrations to isolated PostgreSQL and runs integration tests without skips                                          | Passed; user confirmed hosted CI      |
| SEC-01   | Member response privacy    | Listing, inviting, activating and disabling members return only public user fields; stored credentials remain intact                                              | Verified against local PostgreSQL     |
| SEC-02   | Scoped access              | Tenant, branch and warehouse boundaries hold for reads, commands, reports, downloads and jobs; negative integration tests pass                                    | Verified locally; limits below        |
| SEC-03   | Identity administration    | Privilege delegation and last-admin rules enforced; invitations cannot change another tenant's shared user identity; sensitive changes and audit commit together  | Verified locally                      |
| SEC-04   | Account lifecycle          | Invitation acceptance, verification, password recovery, session management and privileged MFA verified                                                            | Open; Step 6                          |
| SEC-05   | Private report ownership   | Private reports, snapshots, files and job details remain owner-only; only creators can edit or archive definitions                                                | Verified locally                      |
| SEC-06   | Document/export access     | Requests and downloads require source permissions; export workers recheck authority; expiry and private-file ownership enforced                                   | Verified locally                      |
| SEC-07   | Login throttling           | Tenant and platform login limits persist across instances; concurrent attempts cannot bypass limits; untrusted forwarded headers cannot change the client address | Verified locally                      |
| DATA-01  | Stock integrity            | Concurrent adjustments preserve all movements and cannot reduce stock below reserved/quarantined quantities; duplicate product lines handled                      | Verified locally                      |
| DATA-02  | Command integrity          | Stale edits/approvals rejected; critical commands require idempotency; uncertain outcomes have a safe recovery process                                            | Verified locally; legacy limits below |
| DATA-03  | Financial representation   | Money limits match storage; exact rounding and partial-document remainder rules verified                                                                          | Verified locally; storage cap below   |
| FIN-01   | Accounting policy          | Accountant reviews worked examples for costing, receipt clearing, dispatch COGS, adjustments, returns and tax                                                     | Open; policy review required          |
| FIN-02   | Posting and close          | Stock and ledger effects commit together; controlled accounts protected; period overlap/close races tested                                                        | Open                                  |
| FIN-03   | Reports                    | Posted-only totals, accurate historical aging, correct ledger opening balances and subledger/GL reconciliation                                                    | Open                                  |
| FLOW-01  | Sales completion           | Stocked, service and mixed invoices; partial fulfilment, backorders and cancellations verified                                                                    | Open                                  |
| FLOW-02  | Corrections and settlement | Paid-invoice refunds, supplier returns, allocations, payment voids and source-document reversals verified                                                         | Open                                  |
| FLOW-03  | Warehouse and banking      | Count cut-offs, transfer shortages/losses, write-offs, bank charges and cash/bank corrections verified                                                            | Open                                  |
| ASYNC-01 | Deliverable jobs           | Real PDF/email/report outputs, business notifications, import preview and migration reconciliation                                                                | Open                                  |
| ASYNC-02 | Recovery                   | Worker leases/retries, authorization rechecks, webhook replay/recovery and provider selection verified                                                            | Open                                  |
| OPS-01   | Performance                | Paginated queries and representative concurrency/load tests meet agreed workload targets                                                                          | Open                                  |
| OPS-02   | Recovery and release       | Database/file restore drill, alert delivery, migration rehearsal, rollback and incident ownership evidenced                                                       | Open                                  |
| PILOT-01 | Controlled pilot           | Complete purchase-to-payment and order-to-cash examples reconcile with accountant and pilot users                                                                 | Open                                  |

## Check commands

Run `npm run lint`, `npm run typecheck`, `npm test -- --runInBand` and
`npm run build` for the local baseline.

For database tests, use a disposable PostgreSQL database whose name ends in
`_test` or `_qa`. Set `DATABASE_URL` to that database before running
`npx prisma migrate deploy`; set `ORDRA_TEST_DATABASE_URL` to the same database
before running `npm run test:integration`. Never point these commands at live
customer data. The explicit integration command fails if its database URL is
missing or its database name is unsafe.

CI provisions its own PostgreSQL service. A checked-in workflow is not evidence
of a successful hosted CI run; record that result after it executes.

## Current verification limits

Baseline patch checks on 20 November 2026:

- Lint, typecheck and build passed.
- Initial Jest run: 42 suites and 143 tests passed; three PostgreSQL suites
  (four tests) were skipped because no test database was configured.
- Follow-up verification at commit `f5343ee1153c5fbe70c4be3d54027f468b11d160`:
  all 45 migrations applied successfully to a fresh `ordra_test` database.
  `npm run test:integration` passed all three suites and four tests with no skips.
- Database tests verified member response privacy, tenant-scoped role changes
  and audit rollback, and tenant record exports with controlled downloads.
- The explicit integration command also failed as intended when its database
  URL was missing. Hosted CI execution remains unverified.
- The frontend member contract uses the public fields retained by SEC-01.
- The original three modified files were left untouched.

Docker access is available through approved commands. The isolated `ordra_test`
database runs inside the existing `ordra-postgres` container on port 5432.
No production migrations, deployments or external service changes are part of
this baseline work.

## Branch and warehouse access

Users need both an active branch assignment and an explicit warehouse assignment
within that branch. Empty assignments grant no location access. Assignments are
loaded for every authenticated request. `locations.all` allows access to every
location in the tenant, but does not replace the permission for the action.
The migration grants it to existing system Tenant Admin roles; newly provisioned
Tenant Admin roles receive it too. Review custom administrative roles before rollout.

Sales, purchasing, stock, returns, payments and their operational summaries use
location filters. Transfers require access to both warehouses. Payments with
allocations outside the user's scope, and unallocated payments, are hidden from
scoped users. Product and partner master data remain shared within the tenant.

Tenant-wide finance, reporting, exports, downloads, audit and administrative
operations require `locations.all`. Scoped versions of these features are not
implemented. The structure picker returns assigned locations. Export workers
recheck the requester's current permissions before generating files, and cached
command responses cannot be replayed after the actor's location scope changes.

Returns now store their source warehouse. The migration backfills it from
same-tenant dispatches. Older returns without a matching dispatch remain visible
only to users with all-location access and need data reconciliation before being
made available to scoped users.

Local verification on 20 November 2026: all 46 migrations applied to `ordra_test`
inside the existing PostgreSQL container; all four integration suites passed
(13 tests, no skips). Lint, typecheck and build passed, along with 144 unit tests
across 42 suites. The normal unit command skipped the database suites; the
separate integration command above ran all of them. Coverage includes sibling warehouses, other tenants,
out-of-scope reads and commands, empty/revoked assignments, warehouse reassignment,
tenant-wide route denial, export authorization and an allowed sales workflow.
Identity administration verification is recorded below under SEC-03. Hosted CI,
production rollout and representative load testing remain unverified.

## Identity administration

Member and role mutations now load the acting user's current membership and
permissions inside their database transaction. They require the matching manage
permission and `locations.all`. Role creation, permission grants, invitations and
role assignments cannot delegate permissions the actor does not hold. Editing a
role requires authority over all its current permissions; activating or disabling
a member requires authority over that member's effective permissions.

An active administrator must hold `identity.members.manage`, `access.roles.manage`
and `locations.all`, potentially across several roles. Role names do not determine
administrator status. Disabling a member, removing a role or revoking a permission
cannot leave the tenant without one. Administration changes lock the tenant row
before reading authority, so simultaneous demotions cannot both remove the last
administrators. Future member/role mutation paths must use the same lock and checks.

Inviting an existing user leaves their shared name and credentials unchanged.
Duplicate memberships return a conflict. Invitation scopes must reference active
branches and active warehouses within those branches. Disabling a membership
revokes its sessions in the same transaction, without affecting other tenants;
reactivation does not revive those sessions. Sensitive mutations and audit events
commit together, including the invitation's roles/scopes and status-change history.

Verification on 20 November 2026: all five PostgreSQL integration suites passed
(24 tests, no skips) against `ordra_test` in the existing PostgreSQL container.
Tests cover permitted and forbidden delegation, shared identities, cross-tenant
IDs, last-administrator protection, concurrent demotions, stale authority,
authenticated HTTP behavior and forced audit-write failures. Lint, typecheck and
build passed, along with 144 unit tests across 42 suites. The unit command skipped
the database suites; the separate integration command ran all 24 database tests.
No schema migration is needed for this work.

This completes SEC-03's API safeguards. Invitation acceptance/expiry, verification,
password recovery, MFA and session management remain under SEC-04. Hosted CI and
production rollout remain unverified. Existing tenants must have an active
administrator with the three management permissions before restrictive changes
can be made; this work does not automatically elevate custom roles.

## Step 2 completion: reports, files and login protection

The remaining Step 2 findings were P1 access-control gaps. SEC-05 through SEC-07
now pass the local security gate, alongside the previously verified SEC-01 through
SEC-03. The next work package is Step 3 stock and transaction integrity. Account
onboarding and recovery remain in Step 6; they are not prerequisites for closing
this scoped Step 2 gate.

Private saved reports are visible only to their creator, even when another user
has tenant administration permissions. Shared definitions can be read by users
with report access, but only their creator can edit, archive or change sharing.
Snapshots, report files and job-console details follow the current sharing state.
Names are unique per owner, rather than exposing another owner's private name
through a tenant-wide uniqueness conflict. Legacy private reports without an owner
remain inaccessible and need deliberate ownership reconciliation.

Report snapshot requests and reads require the underlying inventory, sales,
purchasing or finance permissions. Document requests and reads require the
corresponding sales/purchasing read permission as well as `documents.manage`.
The job console applies those source permissions too. File downloads recheck the
active membership, source permissions, private-file owner and linked report
visibility. Export files must be completed, persisted and unexpired. Signed links
last at most five minutes and cannot outlive the linked export/snapshot expiry;
already issued links remain usable until their expiry.

Full tenant exports require `operations.data_export.manage`, including requests
through the generic exports endpoint, worker execution and file downloads.
Ordinary `exports.manage` cannot substitute for portability authority. Tenant
exports still use the explicit business-table allowlist, which excludes saved
reports and authentication records. PDF/report generation remains Step 6 work:
there are no report/document render handlers, so queued jobs cannot produce files
until those handlers are implemented with execution-time authorization. Generic
report/record export artifacts remain metadata manifests, not generated reports.

Both login routes use PostgreSQL-backed atomic counters: ten attempts per account
and tenant/authentication realm, and one hundred attempts per client IP, in fixed
15-minute windows. Successful and unsuccessful requests count; success does not
reset the window. Rejected requests return HTTP 429 with `Retry-After`. Only hashed
bucket identifiers are stored, and expired rows are removed in bounded batches.
Database failure does not bypass the limiter. Forwarded addresses are ignored
unless `TRUSTED_PROXY_IPS` explicitly lists the exact proxy IP addresses. Configure
that allowlist for a proxy deployment; otherwise clients share the proxy's limit.

Verification on 20 November 2026: 145 unit tests passed across 42 suites; all six
PostgreSQL integration suites passed (33 tests, no skips). Lint, typecheck and build
passed. The unit command skips
database suites, which were run separately using `npm run test:integration`.
The new tests exercise private/shared report access, snapshot and job/file paths,
source permissions, portability permission revocation, concurrent login attempts,
window expiry, successful login, platform login and forwarded-header spoofing.
The export integration test processes its own fixture job rather than depending
on global queue ordering; it still materializes, stores and downloads the artifact
through the S3-compatible test server. Queue claiming remains covered by worker tests.

The two new migrations add persistent throttle buckets and replace the active
report-name index. All 48 migrations are applied in `ordra_test` inside the existing
PostgreSQL container. Development/production databases and deployed services have
not been changed. Hosted CI and production rollout remain unverified.

## Step 1 hosted CI result

On 20 November 2026, the user confirmed that the Backend checks workflow passed
after the lockfile repair at `8ecc268`. This closes BASE-01 and Step 1. Earlier
statements about unverified hosted CI describe the evidence available at those
earlier checkpoints; this confirmation supersedes them. The run URL was not
provided. The new Step 3 patch still needs its own hosted CI run after push.

## Step 3: stock adjustments and repeated product lines

DATA-01 addressed two P1 defects: adjustments could overwrite a concurrent balance
change or consume protected stock, and repeated sales product lines reused a stale
balance/version during reservation.

Adjustments now create a missing zero balance without duplicating it, lock that
product/location row, and read the balance after taking the lock. Each accepted
adjustment updates the balance, stock movement and audit event in one transaction.
Reductions cannot leave on-hand quantity below reserved plus quarantined quantity.
Invalid or failed first adjustments leave no empty balance row behind. Adjustment
quantities must be finite and use no more than the six decimal places stored by
PostgreSQL, avoiding silent quantity rounding on this path.

Separate sales lines for the same product remain supported, including different
prices and units. Reservation allocates one available-stock budget per product in
base units, then advances the shared balance/version after each line is reserved.
When combined demand exceeds availability, the order records a shortage without
reserving part of it. Repeated purchase products already re-read their balance per
receipt line; regression coverage now verifies that their quantities accumulate
without merging commercial or receipt lines.

Local PostgreSQL verification on 20 November 2026: all seven integration suites
passed (45 tests, no skips), including twelve stock-integrity cases for existing
and first balances, simultaneous reductions, protected quantities, audit rollback,
unit conversions, repeated-product dispatch/receipt, competing reservations and an
adjustment racing reservation. The tests use `ordra_test` in the existing container.
All 145 unit tests across 42 suites passed, as did typecheck, lint and build.
No migration is needed for this patch.

This closes DATA-01, not all of Step 3. Conditional edit/submit/approval checks,
mandatory posting idempotency, uncertain-outcome recovery, money limits/rounding
and period creation/close concurrency remain open. Existing serializable commands
may reject a concurrent request; consistent conflict responses and recovery belong
to DATA-02. This patch does not reconcile previously corrupted stock or finalize
stock valuation and accounting policy.

## Step 3: reviewed order revisions

Sales and purchase order draft edits, submission, cancellation and approval
decisions now require the version the user reviewed. The transaction claims that
version and state before changing lines or adding decision history. Competing
commands return HTTP 409; failed audits roll back the claim and all business
changes. A return/edit/resubmit cycle requires a fresh review even though the
order reaches the same pending status again.

The frontend sends the loaded version and retains the returned version after a
successful edit. A conflict displays the API's reload-and-review message without
automatically retrying an approval against content the user has not seen. This
is a coordinated API/client change: older clients that omit expectedVersion
receive HTTP 400. No schema migration is required.

Local PostgreSQL verification on 20 November 2026: all eight integration suites
passed (65 tests, no skips), including 18 new service regression cases and two
API cases covering mandatory versions, stale conflicts and successful commands.
The service cases exercise competing edits, edit/submit, duplicate submission,
approve/reject, approve/cancel, resubmission and edit/approval audit rollback
for both order types. Location restrictions remain covered through the API.
All 145 unit tests passed; backend lint, typecheck and build passed. Frontend
lint and typecheck passed. Its build compiled and generated pages, then exited
with a security advisory for the installed Next.js version; the framework
upgrade and a successful frontend production build remain outstanding. Browser
interaction was not exercised. Hosted CI for this patch is still pending.

DATA-02 remains open for mandatory posting idempotency and uncertain-outcome
recovery. Financial representation and period creation/close concurrency also
remain in Step 3. This change covers sales and purchase order review commands;
it does not establish version contracts for every other ERP document.

## Step 3: mandatory posting keys and investigation

Critical sales, purchasing, inventory and finance commands now declare mandatory
idempotency explicitly at their handlers (36 endpoints). Missing keys fail before
validation or execution. The existing interceptor still reserves keys uniquely
per tenant, fingerprints the actor/action/location scope and replays completed
responses. The frontend already persists these keys before sending mutations;
no frontend change is required for this patch.

New receipts retain actor, method and path for operator investigation. The
additive migration leaves old receipts intact with null details. It was applied
to ordra_test in the existing PostgreSQL container; development and production
databases have not been migrated. A new read-only request lookup requires audit
read permission and all-location access, enforces tenant scope and excludes
business response bodies. The recovery procedure is in posting-recovery.md.

Receipt completion still follows the business commit. An interrupted completion
can leave a successful posting marked IN_PROGRESS. Such keys never expire, reset
or execute again. Operators must reconcile the source, movements, journal and
audit history before confirming the outcome. Automatic response reconstruction
and audited in-product acknowledgement remain follow-up work for DATA-02; this
patch does not claim those capabilities or close all of Step 3. Financial limits,
rounding and period creation/close concurrency also remain open.

Local verification on 20 November 2026: all 145 unit tests and all 72 PostgreSQL
integration tests passed with no skips in their respective commands. The seven
new API cases cover missing keys on all 36 handlers, simultaneous replay, payload
and actor mismatch, permission/location revocation, tenant-safe investigation,
legacy receipts and a committed stock posting whose receipt-completion write
is forced to fail. Lint, typecheck, schema validation and build passed. All 49
migrations are applied to ordra_test. Hosted CI for this patch remains pending.

## Step 3: atomic posting receipts

The 36 protected commands now commit their saved response inside the business
transaction. Request identity travels explicitly through the authenticated tenant
context. The transaction checks and locks the tenant/key receipt before changing
business records, then saves the response before commit. Existing transaction
isolation levels and options are retained. The interceptor no longer saves a
second response after a protected transaction commits, and refuses to report a
protected command as successful without its transaction receipt.

A receipt-storage failure now rolls back the posting and audit together. A lost
commit acknowledgement or HTTP response leaves a durable COMPLETED receipt whose
response is replayed by the unchanged retry, including on another API process.
This supersedes the commit-to-response gap described at the previous checkpoint
for newly executed protected commands. No schema migration is required.

Older unresolved receipts remain blocked. Failures before the transaction starts
and optional mutations without a business transaction retain conservative manual
investigation; no reset or blind retry was added. The runbook covers these cases.
Rollout must drain older API instances before relying on the new guarantee.

DATA-02 is verified locally for the existing core posting commands, with those
legacy/manual limits. Financial limits and exact rounding (DATA-03), and period
creation/close concurrency remain in Step 3. This is not a full Step 3 completion
or production-readiness claim.

Local verification on 20 November 2026: all 146 unit tests across 42 suites and
all 76 PostgreSQL integration tests across nine suites passed, with no skips in
their respective commands. Lint, typecheck and build passed. Regression evidence
includes lost responses, lost commit acknowledgements, journal/stock/audit rollback
on receipt-storage failure, unchanged retry replay, and conservative handling of
pre-transaction failures. Tests used ordra_test in the existing PostgreSQL
container. No development/production data or deployments were changed. Hosted
CI for this patch remains pending.

## Step 3: financial limits and exact rounding

Financial DTO limits now match existing Int money storage. The API supports
nonnegative amounts up to 2,147,483,647 minor units, and a symmetric negative
bound on explicitly signed fields. Derived line/document totals are checked
before persistence; an individually valid price and quantity cannot bypass the
document limit. Journal line, payment and stock cost service boundaries also
check amounts. Higher-value storage is not implemented: USD amounts above
$21,474,836.47 need a separate schema/API decision before accepting that workload.

Prices times quantities and proportional allocations use exact scaled integer
arithmetic with half-up rounding. Unit conversions must fit Decimal(18,6) exactly
rather than hiding a rounding difference in the stored base quantity. Subtotal
and tax allocations consume the cumulative source entitlement less amounts
already issued, preserving the final remainder across receipts, invoices and
credits. Source locks protect allocation state, and repeated source lines in
one generated document share their running allocation.

The full contract and limitations are in money-and-rounding.md. Existing records
are not rewritten; incompatible historical allocations fail for investigation.
Tax snapshots remain inputs, not a completed tax engine. Zero-total generated
documents remain rejected. End-to-end partial fulfilment, correction workflows,
accounting policy and financial report correctness retain their existing backlog
entries. No migration is required for this patch. Step 3 still needs period
creation and close/post concurrency work.

Local verification on 21 November 2026: all 159 unit tests across 43 suites and
all 85 PostgreSQL integration tests across ten suites passed, with no skips in
their respective commands. Typecheck and build passed. Coverage includes exact
half boundaries, maximum stored amounts, combined-total overflow, precision
rejection, split supplier bills/credits with historical tax snapshots, competing
invoice allocation, and API validation failures with no document writes. Tests
used ordra_test in the existing PostgreSQL container. Existing development and
production records were not changed. Hosted CI for this patch remains pending.

## Currency scope: USD only

The user selected US dollars as the only supported currency on 21 November 2026.
Operational currency checks reject non-USD values even if they match an old
workspace currency. Provisioning and market settings reject non-USD profiles;
market discovery exposes USD profiles only. Master data, sales, purchasing,
bank statement imports and subscription pricing enforce the same rule. Historic
snapshot metadata is preserved instead of being relabelled. The storage limit
remains $21,474,836.47 per stored amount, expressed in cents.

The additive defaults migration does not change existing financial values.
Separately, the owner explicitly approved clearing disposable ordra_dev demo
business data. A full pg_dump backup was restored successfully in an isolated
database before deletion. All 50 migrations were applied to local ordra_dev.
The reset ran in one serializable transaction with write locks, tenant identity
checks, explicit business-table selection and exact preservation checks for
login, sessions, membership, role assignments, branch and warehouse scopes,
locations, chart accounts, mappings, periods, units, categories and subscription.
The existing ordra-demo tenant now uses USD. Its products, partners, prices,
bank account, stock, orders, fulfilment, invoices, bills, credits, payments and
journals were cleared. Stale request receipts, sequences and demo audit records
were cleared together; a new demo.business_data.reset audit event records counts.
The free local demo plan uses USD; no nonzero financial values were relabelled.
The workspace country and timezone were preserved. No replacement business data
was seeded into ordra_dev. The full backup and reset receipt remain outside both
repositories in the chat workspace's ignored private-backups folder.

USD-only verification on 21 November 2026: all 162 unit tests across 43 suites
and all 90 PostgreSQL integration tests across 11 suites passed. The first
parallel check run hit two existing security-suite setup timeouts; rerunning
the full integration suite alone passed without changing timeouts or assertions.
Backend typecheck, lint and build passed. Frontend typecheck and lint for the
request-access page passed; its non-USD market choices were removed. Post-reset
checks confirmed no business records remain, all remaining currency-bearing
pricing records use USD, and the retained login and setup match their snapshots.
Hosted CI for the combined patch remains pending.

Currency cleanup: the separate usd-defaults.integration.spec.ts file was removed;
its three USD-only acceptance tests now live in money-integrity.integration.spec.ts.
The demo seed again uses ordra-demo, owner@ordra-demo.test and local-demo, so
future seeding does not create a separate currency-specific workspace or plan.
The applied USD defaults migration remains part of Prisma's migration history.
No development records were seeded or changed during this file cleanup.
Cleanup verification: all ten tests in the combined money integration suite
passed against ordra_test, along with backend typecheck, lint and diff checks.

## Order revision checks removed at owner request (15 December 2026)

Sales and purchase order edits, submission, cancellation and approval decisions no
longer require expectedVersion. The shared version DTO/helper, frontend revision
state/payloads and order counter increments were removed. Existing version columns
remain unused for database compatibility; no migration or business-data change is
required. Stock-balance version checks, authorization, business-state validation,
audit transactions and posting idempotency remain in place. Earlier DATA-02 stale
order/review guarantees describe historical behavior and no longer apply. Two
people editing the same draft can overwrite each other's changes; approval reviews
the current server record without checking which revision the reviewer opened.

Revision-specific integration coverage was replaced by order workflow coverage:
successive edits and review actions without revision values, state validation and
audit rollback. Database-backed verification requires a disposable test database.

Removal verification: backend and frontend typecheck/lint passed; backend build
passed; all 162 unit tests across 43 suites passed. The revised integration tests
were not executed because no disposable test database was configured and Docker
was unavailable. The first frontend build compiled and generated pages, then was
stopped by a Next.js dependency security advisory; no dependencies were changed.

## Order-edit API test verification (22 December 2026)

The two location-access order workflow tests incorrectly expected an unsupported
`note` field to be accepted. Both update DTOs reject that field through the strict
validation pipe. The tests now assert that rejection leaves the draft unchanged,
then edit supported quantity/price fields and verify saved values, totals through
submission/approval, and exactly one update audit event. No revision values were
added and no API or business-state safeguards were changed.

All 22 location-access tests passed, followed by all 106 integration tests across
12 suites, using the isolated `ordra_settings_20261221_qa` database. Targeted ESLint
and backend typecheck passed. No live tenant records were changed.
