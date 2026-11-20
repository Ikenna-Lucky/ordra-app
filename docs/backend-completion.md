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

| ID       | Work package               | Acceptance criteria                                                                                                                                              | Status                                       |
| -------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| BASE-01  | Repeatable checks          | Lint, types, build and tests pass; CI applies migrations to isolated PostgreSQL and runs integration tests without skips                                         | In progress                                  |
| SEC-01   | Member response privacy    | Listing, inviting, activating and disabling members return only public user fields; stored credentials remain intact                                             | Implemented; PostgreSQL verification pending |
| SEC-02   | Scoped access              | Tenant, branch and warehouse boundaries hold for reads, commands, reports, downloads and jobs; negative integration tests pass                                   | Open                                         |
| SEC-03   | Identity administration    | Privilege delegation and last-admin rules enforced; invitations cannot change another tenant's shared user identity; sensitive changes and audit commit together | Open                                         |
| SEC-04   | Account lifecycle          | Invitation acceptance, verification, password recovery, session revocation, privileged MFA and login throttling verified                                         | Open                                         |
| DATA-01  | Stock integrity            | Concurrent adjustments preserve all movements and cannot reduce stock below reserved/quarantined quantities; duplicate product lines handled                     | Open                                         |
| DATA-02  | Command integrity          | Stale edits/approvals rejected; critical commands require idempotency; uncertain outcomes have a safe recovery process                                           | Open                                         |
| DATA-03  | Financial representation   | Money limits match storage; exact rounding and partial-document remainder rules verified                                                                         | Open                                         |
| FIN-01   | Accounting policy          | Accountant reviews worked examples for costing, receipt clearing, dispatch COGS, adjustments, returns and tax                                                    | Open; policy review required                 |
| FIN-02   | Posting and close          | Stock and ledger effects commit together; controlled accounts protected; period overlap/close races tested                                                       | Open                                         |
| FIN-03   | Reports                    | Posted-only totals, accurate historical aging, correct ledger opening balances and subledger/GL reconciliation                                                   | Open                                         |
| FLOW-01  | Sales completion           | Stocked, service and mixed invoices; partial fulfilment, backorders and cancellations verified                                                                   | Open                                         |
| FLOW-02  | Corrections and settlement | Paid-invoice refunds, supplier returns, allocations, payment voids and source-document reversals verified                                                        | Open                                         |
| FLOW-03  | Warehouse and banking      | Count cut-offs, transfer shortages/losses, write-offs, bank charges and cash/bank corrections verified                                                           | Open                                         |
| ASYNC-01 | Deliverable jobs           | Real PDF/email/report outputs, business notifications, import preview and migration reconciliation                                                               | Open                                         |
| ASYNC-02 | Recovery                   | Worker leases/retries, authorization rechecks, webhook replay/recovery and provider selection verified                                                           | Open                                         |
| OPS-01   | Performance                | Paginated queries and representative concurrency/load tests meet agreed workload targets                                                                         | Open                                         |
| OPS-02   | Recovery and release       | Database/file restore drill, alert delivery, migration rehearsal, rollback and incident ownership evidenced                                                      | Open                                         |
| PILOT-01 | Controlled pilot           | Complete purchase-to-payment and order-to-cash examples reconcile with accountant and pilot users                                                                | Open                                         |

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
- Jest: 42 suites and 143 tests passed; three PostgreSQL suites (four tests)
  skipped because no test database was configured.
- The explicit integration command failed as intended without
  `ORDRA_TEST_DATABASE_URL`; database behavior has not been verified.
- The frontend member contract uses the public fields retained by SEC-01.
- The original three modified files were left untouched.

Docker access is denied in the current session. Database-backed verification
must remain pending until an isolated PostgreSQL database can be reached.
No production migrations, deployments or external service changes are part of
this baseline work.
