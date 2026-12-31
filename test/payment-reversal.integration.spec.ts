import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../src/audit/audit.service';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { InventoryService } from '../src/inventory/inventory.service';
import { PurchasingService } from '../src/purchasing/purchasing.service';
import { SalesService } from '../src/sales/sales.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run.each(['customer', 'supplier'] as const)('Reversing a %s payment (PostgreSQL)', (kind) => {
  let prisma: PrismaClient;
  let finance: FinanceService;
  let inventory: InventoryService;
  let purchasing: PurchasingService;
  let sales: SalesService;
  const reason = { reason: 'Wrong amount' };
  const isCustomer = kind === 'customer';

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    finance = new FinanceService(db);
    inventory = new InventoryService(db, new AuditService(db));
    purchasing = new PurchasingService(db, finance);
    sales = new SalesService(db, finance);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  // A workspace with one posted invoice or bill of 1000.
  async function shop() {
    const { id: tenantId } = await prisma.tenant.create({
      data: { name: 'Payment reversal QA', slug: randomUUID() },
    });
    const context = {
      tenantId,
      locationAccess: { allLocations: true, branchIds: [], warehouseIds: [] },
    };
    await finance.addStandardAccounts(context);
    await finance.createAccountingYear(context, { startMonth: 1 });
    const branch = await prisma.branch.create({ data: { tenantId, code: 'A', name: 'A' } });
    const warehouse = await prisma.warehouse.create({
      data: { tenantId, branchId: branch.id, code: 'A1', name: 'A1' },
    });
    const unit = await prisma.unitOfMeasure.create({
      data: { tenantId, code: 'EA', name: 'Each' },
    });
    const product = await prisma.product.create({
      data: { tenantId, sku: 'QA', name: 'QA', baseUnitId: unit.id },
    });
    const partner = await prisma.partner.create({
      data: { tenantId, partnerType: 'BOTH', name: 'Partner' },
    });
    const cash = await prisma.chartAccount.findFirstOrThrow({ where: { tenantId, code: '1000' } });
    const bank = await prisma.bankAccount.create({
      data: { tenantId, name: 'Bank', ledgerAccountId: cash.id },
    });
    const place = { branchId: branch.id, warehouseId: warehouse.id };

    let documentId: string;
    if (isCustomer) {
      await inventory.postAdjustment(context, {
        productId: product.id,
        warehouseId: warehouse.id,
        quantityDelta: 10,
      });
      const order = await sales.createOrder(context, {
        customerId: partner.id,
        ...place,
        lines: [{ productId: product.id, orderedQty: 10, unitPriceMinor: 100 }],
      });
      await sales.submitOrder(context, order.id);
      await sales.approveOrder(context, order.id, {});
      await sales.reserveApprovedOrder(context, order.id);
      const { dispatch } = await sales.dispatchReservedOrder(context, order.id, { reference: 'D' });
      documentId = (await sales.generateInvoiceFromDispatch(context, dispatch.id, {})).id;
      await sales.postInvoice(context, documentId);
    } else {
      const order = await purchasing.createOrder(context, {
        supplierId: partner.id,
        ...place,
        lines: [{ productId: product.id, orderedQty: 10, unitCostMinor: 100 }],
      });
      await purchasing.submitOrder(context, order.id);
      await purchasing.approveOrder(context, order.id, {});
      const { receipt } = await purchasing.receiveOrder(context, order.id, {
        reference: 'G',
        lines: [{ purchaseOrderLineId: order.lines[0].id, receivedQty: 10 }],
      });
      documentId = (await purchasing.generateSupplierBillFromReceipt(context, receipt.id, {})).id;
      await purchasing.postSupplierBill(context, documentId, {});
    }

    const pay = async (reference: string, amountMinor: number) => {
      const dto = { reference, amountMinor, bankAccountId: bank.id };
      const { payment } = isCustomer
        ? await sales.recordInvoicePayment(context, documentId, dto)
        : await purchasing.recordSupplierPayment(context, documentId, dto);
      return payment;
    };
    const reverse = (id: string, as = context) =>
      isCustomer
        ? sales.reverseCustomerPayment(as, id, reason)
        : purchasing.reverseSupplierPayment(as, id, reason);
    const document = () =>
      isCustomer
        ? prisma.invoice.findUniqueOrThrow({ where: { id: documentId } })
        : prisma.supplierBill.findUniqueOrThrow({ where: { id: documentId } });
    // What each account holds, as code -> debit minus credit.
    const balances = async () => {
      const { accounts, isBalanced } = await finance.getTrialBalance(context, {});
      expect(isBalanced).toBe(true);
      return Object.fromEntries(
        accounts
          .filter(({ debitMinor, creditMinor }) => debitMinor !== creditMinor)
          .map(({ code, debitMinor, creditMinor }) => [code, debitMinor - creditMinor]),
      );
    };
    const totalPaid = async () =>
      isCustomer
        ? (await sales.getSalesControlSummary(context, {})).paymentReceivedMinor
        : (await purchasing.getPurchasingControlSummary(context, {})).paymentMadeMinor;
    return { context, bank, pay, reverse, document, balances, totalPaid };
  }

  it('puts back what is owed and offsets the accounts, but keeps the payment', async () => {
    const { context, pay, reverse, document, balances, totalPaid } = await shop();
    const before = await balances();
    const payment = await pay('P1', 1000);
    expect(await document()).toMatchObject({ outstandingMinor: 0, paymentStatus: 'PAID' });

    const { payment: reversed, journal } = await reverse(payment.id);
    expect(reversed).toMatchObject({
      status: 'VOIDED',
      amountMinor: 1000,
      voidReason: 'Wrong amount',
      voidedAt: expect.any(Date) as Date,
    });
    expect(await document()).toMatchObject({ outstandingMinor: 1000, paymentStatus: 'UNPAID' });
    expect(await balances()).toEqual(before);
    expect(await totalPaid()).toBe(0);
    const original = await prisma.journal.findFirstOrThrow({
      where: { tenantId: context.tenantId, sourceId: payment.id, journalType: 'AUTOMATIC' },
    });
    expect(original.status).toBe('POSTED');
    expect(journal).toMatchObject({ journalType: 'REVERSAL', reversalOfJournalId: original.id });
  });

  it('leaves the other payments alone, and a correct one can follow', async () => {
    const { pay, reverse, document, totalPaid } = await shop();
    await pay('P1', 300);
    const wrong = await pay('P2', 700);
    await reverse(wrong.id);
    expect(await document()).toMatchObject({
      outstandingMinor: 700,
      paymentStatus: 'PARTIALLY_PAID',
    });
    await pay('P3', 70);
    expect(await document()).toMatchObject({ outstandingMinor: 630 });
    expect(await totalPaid()).toBe(370);
  });

  it('reverses only once, even when asked twice together', async () => {
    const { pay, reverse, document } = await shop();
    const payment = await pay('P1', 400);
    const results = await Promise.allSettled([reverse(payment.id), reverse(payment.id)]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    await expect(reverse(payment.id)).rejects.toThrow('already reversed');
    expect((await document()).outstandingMinor).toBe(1000);
  });

  it('asks for the bank match to be undone first, and blocks a new match after', async () => {
    const { context, bank, pay, reverse, document } = await shop();
    const payment = await pay('P1', 400);
    const today = new Date().toISOString().slice(0, 10);
    const statement = await finance.createBankStatement(context, {
      reference: 'B1',
      bankAccountId: bank.id,
      periodStart: today,
      periodEnd: today,
      lines: [
        {
          transactionDate: today,
          direction: isCustomer ? 'INFLOW' : 'OUTFLOW',
          amountMinor: 400,
          description: 'QA',
        },
      ],
    });
    const lineId = statement.lines[0].id;
    const match = () =>
      finance.matchBankStatementLine(context, statement.id, lineId, {
        matchedEntityType: isCustomer ? 'CUSTOMER_PAYMENT' : 'SUPPLIER_PAYMENT',
        matchedEntityId: payment.id,
        note: 'QA',
        amountMinor: 400,
      });
    const matched = await match();
    await expect(reverse(payment.id)).rejects.toThrow('bank');
    expect((await document()).outstandingMinor).toBe(600);

    await finance.reverseBankReconciliationMatch(
      context,
      statement.id,
      lineId,
      matched.lines[0].matches[0].id,
      reason,
    );
    await reverse(payment.id);
    await expect(match()).rejects.toThrow('reversed');
  });

  it('changes nothing when today is not in an open period', async () => {
    const { context, pay, reverse, document } = await shop();
    const payment = await pay('P1', 400);
    await prisma.accountingPeriod.updateMany({
      where: { tenantId: context.tenantId },
      data: { status: 'LOCKED' },
    });
    await expect(reverse(payment.id)).rejects.toThrow('period');
    expect((await document()).outstandingMinor).toBe(600);
    expect(await prisma.journal.count({ where: { tenantId: context.tenantId } })).toBe(2);
  });

  it("does not reverse another workspace's payment", async () => {
    const { pay } = await shop();
    const other = await shop();
    const payment = await pay('P1', 400);
    await expect(other.reverse(payment.id)).rejects.toThrow('not found');
  });
});
