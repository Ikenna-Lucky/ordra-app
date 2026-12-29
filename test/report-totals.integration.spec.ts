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

  it('counts an invoice or bill as overdue from the day after it is due', async () => {
    const { tenantId } = context;
    const partner = await prisma.partner.create({
      data: { tenantId, partnerType: 'BOTH', name: 'Partner' },
    });
    const branch = await prisma.branch.create({ data: { tenantId, code: 'A', name: 'A' } });
    const warehouse = await prisma.warehouse.create({
      data: { tenantId, branchId: branch.id, code: 'A1', name: 'A1' },
    });
    const place = { tenantId, branchId: branch.id, warehouseId: warehouse.id };
    const day = 24 * 60 * 60 * 1000;
    const today = new Date(new Date().toISOString().slice(0, 10));

    for (const dueDate of [new Date(today.getTime() - day), today]) {
      const document = { tenantId, reference: randomUUID() };
      const sale = await prisma.salesOrder.create({
        data: { ...place, reference: randomUUID(), customerId: partner.id },
      });
      const dispatch = await prisma.dispatch.create({
        data: { ...document, salesOrderId: sale.id, warehouseId: warehouse.id },
      });
      await prisma.invoice.create({
        data: {
          ...document,
          invoiceDate: dueDate,
          dueDate,
          outstandingMinor: 1000,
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
          billDate: dueDate,
          dueDate,
          outstandingMinor: 1000,
          supplierId: partner.id,
          purchaseOrderId: purchase.id,
          purchaseReceiptId: receipt.id,
        },
      });
    }

    const overdue = async (query: { asOfDate?: string }) => [
      (await sales.getSalesControlSummary(context, query)).overdueInvoiceCount,
      (await purchasing.getPurchasingControlSummary(context, query)).overdueBillCount,
      (await purchasing.getPurchasingExceptions(context, query)).overduePayables.length,
    ];
    const tomorrow = new Date(today.getTime() + day).toISOString().slice(0, 10);
    expect(await overdue({})).toEqual([1, 1, 1]);
    expect(await overdue({ asOfDate: tomorrow })).toEqual([2, 2, 2]);
  });
});
