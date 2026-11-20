# Investigating an uncertain posting

Use this procedure when a stock, payment or ledger action times out or returns
`OUTCOME_UNCONFIRMED`. A request receipt is not itself a stock movement or journal.
New protected commands commit their saved response with the business transaction.
Retrying an unchanged request recovers that response after a lost connection.
An `IN_PROGRESS` receipt may be running or rolled back; older code could also leave
a committed operation in that state. Elapsed time cannot distinguish those cases.

## First response

1. Keep the request key, tenant, actor, URL and original values from the browser's
   error and pending-action record. Do not change the payload, generate a replacement
   key, clear browser storage, or repeat the action through another account.
2. The original actor may retry the same method, URL, body and key. Authentication,
   permissions and location access are checked again. A saved response is replayed;
   an unresolved request stays blocked. A changed action returns
   `IDEMPOTENCY_MISMATCH` and must be investigated rather than bypassed.
3. An administrator with `audit.events.read` and access to all tenant locations can
   call `GET /api/idempotency/requests/:key`. The lookup is tenant scoped and returns
   status, actor, method, path and timestamps. It omits the cached business response,
   payload and fingerprint. Older receipts have null request details; do not infer
   their actor or action from those missing fields.

## Verify the business outcome

For `RESPONSE_SAVED`, retrieve the original response by the unchanged retry, or
use authorized source-document reads if the original actor no longer has access.
A response is a snapshot of the completed command, not the document's latest state.

For `UNCONFIRMED`, open an incident record and preserve the original payload,
receipt details, request logs and relevant audit records. Before deciding that an
operation did not happen, stop admitting the affected writes, drain every API
instance that could be executing the original call, and verify that no original
database transaction can still commit. Do not kill or reset requests just because
a receipt looks old. If quiescence cannot be established, keep the action blocked.

Trace the original source and generated documents using their tenant, source IDs,
references, actor and logs. Verify the complete transaction:

| Action                                             | Evidence to reconcile                                                                                |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Stock adjustment, quarantine, reservation or count | Product/location, exact quantity, stock movement, balance and audit event                            |
| Dispatch, receipt or return                        | Source lines, generated document, movement quantities, remaining/reserved quantities and audit event |
| Invoice, supplier bill or credit                   | Posted status, source lines, totals, linked balanced journal and audit event                         |
| Payment or reconciliation                          | Payment/reference, allocations, outstanding amount, linked journal or match and audit event          |
| Journal posting or reversal                        | Original/reversal link, status, balanced lines, period and audit event                               |
| Order review action                                | Version, status, approval decision history and audit event                                           |

A timestamp match, an absent audit row or an unchanged screen alone is insufficient.
If records disagree or cannot be uniquely tied to the call, leave the key blocked
and investigate the inconsistency. Do not repair stock balances or ledger totals
with direct SQL.

## Resume safely

- **Committed and reconciled:** record the source/generated IDs, quantities, money
  totals, evidence, reviewer and decision in the incident. Use authorized reads to
  recover the business result. Do not post a replacement. Once the operator has
  confirmed this result to the user, the exact browser pending-action entry may be
  retired under that incident so a _new, separate_ action can proceed. Keep the
  server receipt permanently; the old key must never execute again.
- **Proven rolled back, with no original execution left:** document the transaction
  evidence and obtain a second operator review before authorizing a corrected or
  replacement action with a new key. Preserve the old receipt and incident link.
  If rollback cannot be proved, this branch does not apply.
- **Still uncertain:** keep the receipt and browser action blocked. Escalate with
  the evidence; do not invent a response or use another key to test whether it ran.

The lookup is deliberately read-only. There is no HTTP reset, forced replay or
receipt deletion endpoint. Never change an unresolved receipt to `COMPLETED` with
a guessed response. Never expire or delete unresolved keys in a cleanup job.

## Transaction receipts and older requests

All 36 protected posting commands now save the result under their request key in
one transaction with the stock/document/ledger changes and audit history. If saving
the receipt fails, that entire transaction rolls back. If commit succeeds but the
connection fails before its acknowledgement or HTTP response arrives, the receipt
is already COMPLETED. An unchanged retry retrieves its saved response without
executing the business operation, even on another API process.

This guarantee applies after every API instance is running the new code. Drain
older instances during rollout; do not infer the outcome of their receipts from
creation timestamps alone. Existing unresolved receipts are never adopted or reset.
Pre-transaction failures, legacy mutations without a transaction and older unresolved
requests still need the investigation above. There is no automatic retry of their
business operation and no in-product administrator acknowledgement/reset action.
