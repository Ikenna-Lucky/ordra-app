import { PrismaClient, TaxType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../src/audit/audit.service';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { InventoryService } from '../src/inventory/inventory.service';
import { MasterDataService } from '../src/master-data/master-data.service';
import { PurchasingService } from '../src/purchasing/purchasing.service';
import { SalesService } from '../src/sales/sales.service';
import { administrationFixture } from './administration-fixture';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Sales tax (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let finance: FinanceService;
  let inventory: InventoryService;
  let master: MasterDataService;
  let purchasing: PurchasingService;
  let sales: SalesService;

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    finance = new FinanceService(db);
    inventory = new InventoryService(db, new AuditService(db));
    master = new MasterDataService(db, new AuditService(db));
    purchasing = new PurchasingService(db, finance);
    sales = new SalesService(db, finance);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function shop() {
    const { id: tenantId } = await prisma.tenant.create({
      data: { name: 'Sales tax QA', slug: randomUUID() },
    });
    const { context: admin } = await administrationFixture(prisma, tenantId);
    const context = {
      ...admin,
      locationAccess: { allLocations: true, branchIds: [], warehouseIds: [] },
    };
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
    await finance.addStandardAccounts(context);
    await finance.createAccountingYear(context, { startMonth: 1 });

    const place = { branchId: branch.id, warehouseId: warehouse.id };
    const tax = (code: string, ratePercent?: number, extra = {}) =>
      master.createTaxCode(context, {
        code,
        name: code,
        taxType: TaxType.SALES_TAX,
        ratePercent,
        effectiveFrom: '2026-01-01',
        ...extra,
      });
    const line = (orderedQty: number, amount: number, taxCodeId?: string, discountMinor = 0) => ({
      productId: product.id,
      orderedQty,
      unitPriceMinor: amount,
      unitCostMinor: amount,
      discountMinor,
      taxCodeId,
    });
    const sell = (lines: ReturnType<typeof line>[], orderDate?: string) =>
      sales.createOrder(context, { customerId: partner.id, ...place, orderDate, lines });
    const buy = (lines: ReturnType<typeof line>[]) =>
      purchasing.createOrder(context, { supplierId: partner.id, ...place, lines });
    return { context, product, warehouse, tax, line, sell, buy };
  }

  // What a document did to each account, by account code.
  async function posted(tenantId: string, sourceId: string) {
    const lines = await prisma.journalLine.findMany({
      where: { tenantId, journal: { sourceId } },
      include: { account: true },
    });
    return Object.fromEntries(
      lines.map((line) => [line.account.code, line.debitMinor - line.creditMinor]),
    );
  }

  it('adds tax to each line after its discount', async () => {
    const { tax, line, sell } = await shop();
    const newYork = await tax('NYC', 8.875);

    expect(await sell([line(1, 10000, newYork.id)])).toMatchObject({
      subtotalMinor: 10000,
      taxTotalMinor: 888,
      grandTotalMinor: 10888,
    });
    const order = await sell([line(2, 5000, newYork.id, 2000), line(1, 1000)]);
    expect(order).toMatchObject({ subtotalMinor: 9000, taxTotalMinor: 710, grandTotalMinor: 9710 });
    expect(order.lines.map((item) => item.taxTotalMinor).sort()).toEqual([0, 710]);
  });

  it('works the tax out again when a draft changes', async () => {
    const { context, tax, line, sell, buy } = await shop();
    const seven = await tax('SEVEN', 7);
    const sale = await sell([line(1, 10000, seven.id)]);
    expect(
      await sales.updateDraftOrder(context, sale.id, { lines: [line(2, 10000, seven.id)] }),
    ).toMatchObject({ taxTotalMinor: 1400, grandTotalMinor: 21400 });
    expect(
      await sales.updateDraftOrder(context, sale.id, { lines: [line(2, 10000)] }),
    ).toMatchObject({ taxTotalMinor: 0, grandTotalMinor: 20000 });
    const purchase = await buy([line(1, 10000, seven.id)]);
    expect(
      await purchasing.updateDraftOrder(context, purchase.id, {
        lines: [line(3, 10000, seven.id)],
      }),
    ).toMatchObject({ taxTotalMinor: 2100, grandTotalMinor: 32100 });
  });

  it('carries the tax to the invoice, the accounts and the credit note', async () => {
    const { context, product, warehouse, tax, line, sell } = await shop();
    const order = await sell([line(3, 3333, (await tax('NYC', 8.875)).id)]);
    expect(order.taxTotalMinor).toBe(887);
    await sales.submitOrder(context, order.id);
    await sales.approveOrder(context, order.id, {});
    await inventory.postAdjustment(context, {
      productId: product.id,
      warehouseId: warehouse.id,
      quantityDelta: 3,
    });
    await sales.reserveApprovedOrder(context, order.id);
    const { dispatch } = await sales.dispatchReservedOrder(context, order.id, { reference: 'D' });
    const invoice = await sales.generateInvoiceFromDispatch(context, dispatch.id, {});
    expect(invoice).toMatchObject({ taxTotalMinor: 887, grandTotalMinor: 10886 });
    await sales.postInvoice(context, invoice.id);
    expect(await posted(context.tenantId, invoice.id)).toEqual({
      1100: 10886,
      2100: -887,
      4000: -9999,
    });

    const returned = await sales.createCustomerReturn(context, {
      dispatchId: dispatch.id,
      reference: 'R',
      lines: [{ dispatchLineId: dispatch.lines[0].id, requestedQty: 1 }],
    });
    await sales.receiveCustomerReturn(context, returned.id, {
      lines: [
        { returnLineId: returned.lines[0].id, receivedQty: 1, restockQty: 1, writeOffQty: 0 },
      ],
    });
    const credit = await sales.generateCreditNoteFromReturn(context, returned.id, {
      invoiceId: invoice.id,
      reference: 'C',
    });
    expect(credit).toMatchObject({ subtotalMinor: 3333, taxTotalMinor: 296 });
  });

  it('adds sales tax on a purchase to the cost, and keeps VAT to claim back', async () => {
    const { context, tax, line, buy } = await shop();
    const salesTax = await tax('NYC', 8.875);
    const vat = await tax('VAT', 20, { taxType: TaxType.VAT });
    const order = await buy([line(1, 10000, salesTax.id), line(1, 5000, vat.id)]);
    expect(order).toMatchObject({ taxTotalMinor: 1888, grandTotalMinor: 16888 });
    await purchasing.submitOrder(context, order.id);
    await purchasing.approveOrder(context, order.id, {});
    const { receipt } = await purchasing.receiveOrder(context, order.id, {
      reference: 'G',
      lines: order.lines.map(({ id }) => ({ purchaseOrderLineId: id, receivedQty: 1 })),
    });
    const bill = await purchasing.generateSupplierBillFromReceipt(context, receipt.id, {});
    await purchasing.postSupplierBill(context, bill.id, {});
    const journal = await posted(context.tenantId, bill.id);
    expect(journal[1200]).toBe(1000);
    expect(journal[2000]).toBe(-16888);
    expect(Object.values(journal).sort((a, b) => a - b)).toEqual([-16888, 1000, 15888]);
  });

  it('refuses a tax code that cannot be used, and never charges zero by mistake', async () => {
    const { context, tax, line, sell, buy } = await shop();
    const other = await shop();
    const year = await tax('YEAR', 7, { effectiveFrom: '2026-03-01', effectiveTo: '2026-03-31' });
    const at = (date: string) => sell([line(1, 10000, year.id)], date);
    await expect(at('2026-02-28')).rejects.toThrow('YEAR');
    await expect(at('2026-04-01')).rejects.toThrow('YEAR');
    expect(await at('2026-03-01')).toMatchObject({ taxTotalMinor: 700 });
    expect(await at('2026-03-31T18:00:00.000Z')).toMatchObject({ taxTotalMinor: 700 });

    const withheld = await tax('WHT', 5, { taxType: TaxType.WITHHOLDING });
    await expect(sell([line(1, 10000, withheld.id)])).rejects.toThrow('WHT');
    const oldCode = await prisma.taxCode.create({
      data: {
        tenantId: context.tenantId,
        code: 'OLD',
        name: 'Old',
        taxType: TaxType.VAT,
        effectiveFrom: new Date('2026-01-01'),
      },
    });
    await expect(sell([line(1, 10000, oldCode.id)])).rejects.toThrow('OLD');
    const foreign = await other.tax('NYC', 8.875);
    await expect(sell([line(1, 10000, foreign.id)])).rejects.toThrow('not found');
    await expect(buy([line(1, 10000, foreign.id)])).rejects.toThrow('not found');
  });

  it('charges nothing for an exempt code and needs a rate for the others', async () => {
    const { tax, line, sell } = await shop();
    const exempt = await tax('EXEMPT', undefined, { taxType: TaxType.EXEMPT });
    expect(await sell([line(1, 10000, exempt.id)])).toMatchObject({ taxTotalMinor: 0 });
    await expect(tax('NONE')).rejects.toThrow('rate');
    await expect(tax('WRONG', 5, { taxType: TaxType.EXEMPT })).rejects.toThrow('rate');
  });

  it('turns a code off without changing orders that used it', async () => {
    const { context, tax, line, sell } = await shop();
    const other = await shop();
    const code = await tax('SEVEN', 7);
    const order = await sell([line(1, 10000, code.id)]);
    await expect(master.updateTaxCode(other.context, code.id, { isActive: false })).rejects.toThrow(
      'not found',
    );
    await master.updateTaxCode(context, code.id, { isActive: false });
    await expect(sell([line(1, 10000, code.id)])).rejects.toThrow('SEVEN');
    expect(await sales.getOrder(context, order.id)).toMatchObject({ taxTotalMinor: 700 });
    await master.updateTaxCode(context, code.id, { isActive: true });
    expect(await sell([line(1, 10000, code.id)])).toMatchObject({ taxTotalMinor: 700 });
    expect(
      await prisma.auditEvent.count({
        where: { tenantId: context.tenantId, action: 'TAX_CODE_UPDATED' },
      }),
    ).toBe(2);
  });
});
