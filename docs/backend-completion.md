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

| ID       | Work package               | Acceptance criteria                                                                                                                                              | Status                            |
| -------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| BASE-01  | Repeatable checks          | Lint, types, build and tests pass; CI applies migrations to isolated PostgreSQL and runs integration tests without skips                                         | In progress                       |
| SEC-01   | Member response privacy    | Listing, inviting, activating and disabling members return only public user fields; stored credentials remain intact                                             | Verified against local PostgreSQL |
| SEC-02   | Scoped access              | Tenant, branch and warehouse boundaries hold for reads, commands, reports, downloads and jobs; negative integration tests pass                                   | Verified locally; limits below    |
| SEC-03   | Identity administration    | Privilege delegation and last-admin rules enforced; invitations cannot change another tenant's shared user identity; sensitive changes and audit commit together | Verified locally                  |
| SEC-04   | Account lifecycle          | Invitation acceptance, verification, password recovery, session revocation, privileged MFA and login throttling verified                                         | Open                              |
| DATA-01  | Stock integrity            | Concurrent adjustments preserve all movements and cannot reduce stock below reserved/quarantined quantities; duplicate product lines handled                     | Open                              |
| DATA-02  | Command integrity          | Stale edits/approvals rejected; critical commands require idempotency; uncertain outcomes have a safe recovery process                                           | Open                              |
| DATA-03  | Financial representation   | Money limits match storage; exact rounding and partial-document remainder rules verified                                                                         | Open                              |
| FIN-01   | Accounting policy          | Accountant reviews worked examples for costing, receipt clearing, dispatch COGS, adjustments, returns and tax                                                    | Open; policy review required      |
| FIN-02   | Posting and close          | Stock and ledger effects commit together; controlled accounts protected; period overlap/close races tested                                                       | Open                              |
| FIN-03   | Reports                    | Posted-only totals, accurate historical aging, correct ledger opening balances and subledger/GL reconciliation                                                   | Open                              |
| FLOW-01  | Sales completion           | Stocked, service and mixed invoices; partial fulfilment, backorders and cancellations verified                                                                   | Open                              |
| FLOW-02  | Corrections and settlement | Paid-invoice refunds, supplier returns, allocations, payment voids and source-document reversals verified                                                        | Open                              |
| FLOW-03  | Warehouse and banking      | Count cut-offs, transfer shortages/losses, write-offs, bank charges and cash/bank corrections verified                                                           | Open                              |
| ASYNC-01 | Deliverable jobs           | Real PDF/email/report outputs, business notifications, import preview and migration reconciliation                                                               | Open                              |
| ASYNC-02 | Recovery                   | Worker leases/retries, authorization rechecks, webhook replay/recovery and provider selection verified                                                           | Open                              |
| OPS-01   | Performance                | Paginated queries and representative concurrency/load tests meet agreed workload targets                                                                         | Open                              |
| OPS-02   | Recovery and release       | Database/file restore drill, alert delivery, migration rehearsal, rollback and incident ownership evidenced                                                      | Open                              |
| PILOT-01 | Controlled pilot           | Complete purchase-to-payment and order-to-cash examples reconcile with accountant and pilot users                                                                | Open                              |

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
password recovery, MFA and login throttling remain under SEC-04. Hosted CI and
production rollout remain unverified. Existing tenants must have an active
administrator with the three management permissions before restrictive changes
can be made; this work does not automatically elevate custom roles.
