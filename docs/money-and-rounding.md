# Money limits and rounding

## Storage and API contract

Money remains a JSON integer in minor currency units. Current PostgreSQL money
columns are signed 32-bit integers. Nonnegative inputs and stored document/line
totals therefore accept 0 through 2,147,483,647 minor units. Fields such as payments
retain their stricter positive minimum. Signed statement balances and stock cost
deltas use the symmetric range -2,147,483,647 through 2,147,483,647.

For USD, the maximum is $21,474,836.47 per stored amount. This is an existing
storage constraint, not newly added support for high-value transactions. Values
above it now receive validation errors instead of reaching PostgreSQL and failing
as server errors. Product and price-list amounts, order prices/discounts, payments,
manual journal lines, bank matches/statements and stock cost inputs use that bound.
Calculated order, invoice, supplier bill and credit note totals must fit too, even
when each individual input fits. No schema migration or API number/string change
is part of this patch. Raising capacity needs a coordinated storage/API change.

## Calculation rules

- Quantities and conversion results must fit Decimal(18,6) exactly. Inputs or unit
  conversions that require storage rounding are rejected.
- Price times ordered quantity is calculated with scaled integers. Round half up
  once to an integer minor amount, then subtract the integer line discount.
  For example, 100 minor units times 0.285 produces 29, and a discount of 4 leaves 25.
- Document subtotal, tax and grand total are sums of stored integer line amounts.
  A line total must equal its subtotal plus tax. Do not round the document again.
- Allocation from a source uses base quantities. For each source line, round its
  amount times the cumulative allocated quantity divided by source quantity, then
  subtract the amounts already issued. Subtotal and tax are allocated separately.
  A 100-unit subtotal split into thirds yields 33, 34 and 33. A historical tax
  snapshot of 7 split the same way yields 2, 3 and 2. Full allocation totals 107.
- Generated drafts already reserve their quantity and money allocation. All issued
  source-linked lines count, including historical cancelled/reversed documents;
  document correction must explicitly reconcile those allocations before reuse.
  This patch does not add cancellation or reversal workflows.

Supplier bills share allocation state by purchase order line; invoices by sales
order line; customer credits by invoice line. Source locks and the existing
transaction isolation prevent competing documents from spending the same rounding
remainder. Repeated source lines within a single generated document also advance
the in-memory allocation before the next line is calculated.

## Historical data and remaining scope

Existing documents are not rewritten. New allocations use amounts already issued,
so a final split absorbs a legitimate historical rounding remainder. Allocations
that exceed source quantities/amounts or require a negative amount fail for
investigation instead of silently changing posted history.

Tax calculation, effective dates, costing policy, valuation, reports and accounting
reconciliation remain separate work packages. Tax examples in regression fixtures
represent historical stored snapshots; they do not claim the tax engine is complete.
Partial fulfilment and document correction journeys remain under Step 5. The
existing restriction against generating a zero-total invoice/bill/credit is retained.
