import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { PurchasingService } from '../src/purchasing/purchasing.service';
import { SalesService } from '../src/sales/sales.service';
import { TenantContext } from '../src/tenancy/tenancy.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Ledger and report totals (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let finance: FinanceService;
  let sales: SalesService;
  let purchasing: PurchasingService;
  let context: TenantContext;
  let periodId: string;
  let cashId: string;
  let incomeId: string;

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    finance = new FinanceService(db);
    sales = new SalesService(db, finance);
    purchasing = new PurchasingService(db, finance);
  });
  beforeEach(async () => {
    const { id: tenantId } = await prisma.tenant.create({
      data: { name: 'Report totals QA', slug: randomUUID() },
    });
    context = {
      tenantId,
      locationAccess: { allLocations: true, branchIds: [], warehouseIds: [] },
    };
    periodId = (
      await prisma.accountingPeriod.create({
        data: {
          tenantId,
          name: '2026',
          periodStart: new Date('2026-01-01'),
          periodEnd: new Date('2026-12-31'),
        },
      })
    ).id;
    cashId = (
      await prisma.chartAccount.create({
        data: { tenantId, code: '1000', name: 'Cash', accountType: 'ASSET' },
      })
    ).id;
    incomeId = (
      await prisma.chartAccount.create({
        data: { tenantId, code: '4000', name: 'Sales', accountType: 'INCOME' },
      })
    ).id;
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const post = (date: string, amountMinor: number) =>
    prisma.journal.create({
      data: {
        tenantId: context.tenantId,
        reference: randomUUID(),
        status: 'POSTED',
        journalDate: new Date(date),
        periodId,
        lines: {
          create: [
            { tenantId: context.tenantId, accountId: cashId, debitMinor: amountMinor },
            { tenantId: context.tenantId, accountId: incomeId, creditMinor: amountMinor },
          ],
        },
      },
    });

  it.each([{}, { endDate: '2026-12-31' }])(
    'starts the ledger at zero when there is no start date: %j',
    async (query) => {
      await post('2026-12-01', 6000);
      await post('2026-12-02', 4000);

      const ledger = await finance.getAccountLedger(context, cashId, query);
      expect(ledger.openingBalanceMinor).toBe(0);
      expect(ledger.movements.map((line) => line.runningBalanceMinor)).toEqual([6000, 10000]);
      expect(ledger.closingBalanceMinor).toBe(10000);
    },
  );

  it('opens the ledger with only the entries before the start date', async () => {
    await post('2026-11-30T23:59:59.999Z', 6000);
    await post('2026-12-01', 4000);

    const ledger = await finance.getAccountLedger(context, cashId, { startDate: '2026-12-01' });
    expect(ledger.openingBalanceMinor).toBe(6000);
    expect(ledger.movements).toHaveLength(1);
    expect(ledger.closingBalanceMinor).toBe(10000);
  });

  it.each([{ endDate: '2026-12-31' }, { asOfDate: '2026-12-31' }])(
    'includes the whole last day and nothing after it: %j',
    async (query) => {
      await post('2026-12-31T23:59:59.999Z', 6000);
      await post('2027-01-01', 4000);

      const trialBalance = await finance.getTrialBalance(context, query);
      expect(trialBalance.totalDebitMinor).toBe(6000);
      expect(trialBalance.totalCreditMinor).toBe(6000);
      const ledger = await finance.getAccountLedger(context, cashId, query);
      expect(ledger.closingBalanceMinor).toBe(6000);
    },
  );

  it('includes the whole last day in sales and purchasing summaries', async () => {
    const { tenantId } = context;
    const partner = await prisma.partner.create({
      data: { tenantId, partnerType: 'BOTH', name: 'Partner' },
    });
    const branch = await prisma.branch.create({ data: { tenantId, code: 'A', name: 'A' } });
    const warehouse = await prisma.warehouse.create({
      data: { tenantId, branchId: branch.id, code: 'A1', name: 'A1' },
    });
    for (const createdAt of [new Date('2026-12-31T15:00:00Z'), new Date('2027-01-01')]) {
      const order = {
        tenantId,
        reference: randomUUID(),
        branchId: branch.id,
        warehouseId: warehouse.id,
        createdAt,
      };
      await prisma.salesOrder.create({ data: { ...order, customerId: partner.id } });
      await prisma.purchaseOrder.create({ data: { ...order, supplierId: partner.id } });
    }

    const query = { startDate: '2026-12-31', endDate: '2026-12-31' };
    expect((await sales.getSalesControlSummary(context, query)).orderCount).toBe(1);
    expect((await purchasing.getPurchasingControlSummary(context, query)).orderCount).toBe(1);
  });

  // Returns a function that saves an invoice and a matching supplier bill.
  async function documentMaker() {
    const { tenantId } = context;
    const partner = await prisma.partner.create({
      data: { tenantId, partnerType: 'BOTH', name: 'Partner' },
    });
    const branch = await prisma.branch.create({ data: { tenantId, code: 'A', name: 'A' } });
    const warehouse = await prisma.warehouse.create({
      data: { tenantId, branchId: branch.id, code: 'A1', name: 'A1' },
    });
    const place = { tenantId, branchId: branch.id, warehouseId: warehouse.id };

    const create = async (
      date: Date,
      amountMinor: number,
      status: 'DRAFT' | 'POSTED' | 'CANCELLED' | 'REVERSED',
    ) => {
      const document = { tenantId, reference: randomUUID() };
      const sale = await prisma.salesOrder.create({
        data: { ...place, reference: randomUUID(), customerId: partner.id },
      });
      const dispatch = await prisma.dispatch.create({
        data: { ...document, salesOrderId: sale.id, warehouseId: warehouse.id },
      });
      const invoice = await prisma.invoice.create({
        data: {
          ...document,
          status,
          invoiceDate: date,
          dueDate: date,
          grandTotalMinor: amountMinor,
          outstandingMinor: amountMinor,
          customerId: partner.id,
          salesOrderId: sale.id,
          dispatchId: dispatch.id,
        },
      });
      const purchase = await prisma.purchaseOrder.create({
        data: { ...place, reference: randomUUID(), supplierId: partner.id },
      });
      const receipt = await prisma.purchaseReceipt.create({
        data: { ...document, purchaseOrderId: purchase.id, warehouseId: warehouse.id },
      });
      await prisma.supplierBill.create({
        data: {
          ...document,
          status,
          billDate: date,
          dueDate: date,
          grandTotalMinor: amountMinor,
          outstandingMinor: amountMinor,
          supplierId: partner.id,
          purchaseOrderId: purchase.id,
          purchaseReceiptId: receipt.id,
        },
      });
      return invoice.id;
    };
    return { create, partnerId: partner.id };
  }

  it('counts an invoice or bill as overdue from the day after it is due', async () => {
    const { create } = await documentMaker();
    const day = 24 * 60 * 60 * 1000;
    const today = new Date(new Date().toISOString().slice(0, 10));

    for (const dueDate of [new Date(today.getTime() - day), today])
      await create(dueDate, 1000, 'POSTED');

    const overdue = async (query: { asOfDate?: string }) => [
      (await sales.getSalesControlSummary(context, query)).overdueInvoiceCount,
      (await purchasing.getPurchasingControlSummary(context, query)).overdueBillCount,
      (await purchasing.getPurchasingExceptions(context, query)).overduePayables.length,
    ];
    const tomorrow = new Date(today.getTime() + day).toISOString().slice(0, 10);
    expect(await overdue({})).toEqual([1, 1, 1]);
    expect(await overdue({ asOfDate: tomorrow })).toEqual([2, 2, 2]);
  });

  it('leaves draft, cancelled and reversed invoices and bills out of the totals', async () => {
    const { create } = await documentMaker();
    const date = new Date('2026-11-10');
    await create(date, 1000, 'POSTED');
    for (const status of ['DRAFT', 'CANCELLED', 'REVERSED'] as const)
      await create(date, 5000, status);

    const query = { asOfDate: '2026-12-15' };
    const sold = await sales.getSalesControlSummary(context, query);
    expect([sold.invoicedMinor, sold.invoiceOutstandingMinor]).toEqual([1000, 1000]);
    expect([sold.openInvoiceCount, sold.overdueInvoiceCount]).toEqual([1, 1]);
    expect((await sales.getReceivablesAging(context, query)).totalOutstandingMinor).toBe(1000);

    const bought = await purchasing.getPurchasingControlSummary(context, query);
    expect([bought.billedMinor, bought.billOutstandingMinor]).toEqual([1000, 1000]);
    expect([bought.openBillCount, bought.overdueBillCount]).toEqual([1, 1]);
    expect((await purchasing.getPayablesAging(context, query)).totalOutstandingMinor).toBe(1000);
    const { overduePayables } = await purchasing.getPurchasingExceptions(context, query);
    expect(overduePayables).toHaveLength(1);
  });

  it('leaves draft credit notes and voided payments out of the totals', async () => {
    const { create, partnerId } = await documentMaker();
    const { tenantId } = context;
    const invoiceId = await create(new Date('2026-11-10'), 1000, 'POSTED');
    for (const status of ['POSTED', 'DRAFT'] as const) {
      const returned = await prisma.return.create({
        data: {
          tenantId,
          reference: randomUUID(),
          returnType: 'CUSTOMER_RETURN',
          partnerId,
          sourceType: 'INVOICE',
          sourceId: invoiceId,
        },
      });
      await prisma.creditNote.create({
        data: {
          tenantId,
          reference: randomUUID(),
          customerId: partnerId,
          invoiceId,
          returnId: returned.id,
          status,
          grandTotalMinor: 100,
        },
      });
    }
    for (const status of ['RECORDED', 'VOIDED'] as const) {
      const payment = { tenantId, reference: randomUUID(), status, amountMinor: 300 };
      await prisma.customerPayment.create({ data: { ...payment, customerId: partnerId } });
      await prisma.supplierPayment.create({ data: { ...payment, supplierId: partnerId } });
    }

    const sold = await sales.getSalesControlSummary(context, {});
    expect([sold.creditedMinor, sold.netSalesMinor, sold.paymentReceivedMinor]).toEqual([
      100, 900, 300,
    ]);
    const bought = await purchasing.getPurchasingControlSummary(context, {});
    expect(bought.paymentMadeMinor).toBe(300);
  });

  it('gives invoiced and collected amounts for the last six months', async () => {
    const { create, partnerId } = await documentMaker();
    const pay = (date: string, amountMinor: number, status?: 'VOIDED') =>
      prisma.customerPayment.create({
        data: {
          tenantId: context.tenantId,
          reference: randomUUID(),
          customerId: partnerId,
          paymentDate: new Date(date),
          amountMinor,
          status,
        },
      });
    await create(new Date('2026-08-31T23:59:59.999Z'), 9000, 'POSTED');
    await create(new Date('2026-09-01'), 1000, 'POSTED');
    await create(new Date('2027-01-31T23:59:59.999Z'), 3000, 'POSTED');
    await create(new Date('2027-01-31'), 5000, 'DRAFT');
    await pay('2026-12-31T23:59:59.999Z', 400);
    await pay('2027-01-01', 600);
    await pay('2027-01-02', 5000, 'VOIDED');
    await create(new Date('2027-03-01'), 7000, 'POSTED');

    expect(await sales.getMonthlySales(context, { asOfDate: '2027-02-28' })).toEqual({
      months: [
        { month: '2026-09', invoicedMinor: 1000, collectedMinor: 0 },
        { month: '2026-10', invoicedMinor: 0, collectedMinor: 0 },
        { month: '2026-11', invoicedMinor: 0, collectedMinor: 0 },
        { month: '2026-12', invoicedMinor: 0, collectedMinor: 400 },
        { month: '2027-01', invoicedMinor: 3000, collectedMinor: 600 },
        { month: '2027-02', invoicedMinor: 0, collectedMinor: 0 },
      ],
    });
  });

  it('keeps monthly sales inside the workspace', async () => {
    const { create } = await documentMaker();
    await create(new Date('2027-02-01'), 1000, 'POSTED');
    const other = await prisma.tenant.create({ data: { name: 'Other QA', slug: randomUUID() } });

    const { months } = await sales.getMonthlySales(
      { ...context, tenantId: other.id },
      { asOfDate: '2027-02-28' },
    );
    expect(months.every((month) => month.invoicedMinor === 0)).toBe(true);
  });
});
