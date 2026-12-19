import { BadRequestException } from '@nestjs/common';
import { MasterDataService } from '../src/master-data/master-data.service';
import { PasswordService } from '../src/auth/password.service';
import { TenantsService } from '../src/tenants/tenants.service';
import { seedMarketProfiles } from '../prisma/seed/market-profiles.seed';
import { seedInvitedBetaPlan } from '../prisma/seed/invited-beta-plan.seed';
import { MAX_MONEY_MINOR } from '../src/common/money';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../src/audit/audit.service';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { InventoryService } from '../src/inventory/inventory.service';
import { PurchasingService } from '../src/purchasing/purchasing.service';
import { SalesService } from '../src/sales/sales.service';
import { TenantContext } from '../src/tenancy/tenancy.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Money storage and document allocation (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let inventory: InventoryService;
  let sales: SalesService;
  let purchasing: PurchasingService;
  let context: TenantContext;
  let warehouseId: string;
  let branchId: string;
  let productId: string;
  let partnerId: string;

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    const finance = new FinanceService(db);
    inventory = new InventoryService(db, new AuditService(db));
    sales = new SalesService(db, finance);
    purchasing = new PurchasingService(db, finance);
  });
  beforeEach(async () => {
    const tenant = await prisma.tenant.create({
      data: { name: 'Money integrity QA', slug: randomUUID() },
    });
    context = {
      tenantId: tenant.id,
      locationAccess: { allLocations: true, branchIds: [], warehouseIds: [] },
    };
    branchId = (await prisma.branch.create({ data: { tenantId: tenant.id, code: 'A', name: 'A' } }))
      .id;
    warehouseId = (
      await prisma.warehouse.create({
        data: { tenantId: tenant.id, branchId, code: 'A1', name: 'A1' },
      })
    ).id;
    const unit = await prisma.unitOfMeasure.create({
      data: { tenantId: tenant.id, code: 'EA', name: 'Each' },
    });
    productId = (
      await prisma.product.create({
        data: { tenantId: tenant.id, sku: 'QA', name: 'QA', baseUnitId: unit.id },
      })
    ).id;
    partnerId = (
      await prisma.partner.create({
        data: { tenantId: tenant.id, partnerType: 'BOTH', name: 'Partner' },
      })
    ).id;
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function carton(factor: number) {
    const product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    const unit = await prisma.unitOfMeasure.create({
      data: { tenantId: context.tenantId, code: 'BOX', name: 'Box' },
    });
    await prisma.productUnitConversion.create({
      data: {
        tenantId: context.tenantId,
        productId,
        fromUnitId: unit.id,
        toUnitId: product.baseUnitId,
        factor,
      },
    });
    return unit.id;
  }
  const sale = (orderedQty: number, unitPriceMinor: number, unitId?: string) =>
    sales.createOrder(context, {
      customerId: partnerId,
      branchId,
      warehouseId,
      lines: [{ productId, orderedQty, unitPriceMinor, unitId }],
    });
  const purchase = (orderedQty: number, unitCostMinor: number, unitId?: string) =>
    purchasing.createOrder(context, {
      supplierId: partnerId,
      branchId,
      warehouseId,
      lines: [{ productId, orderedQty, unitCostMinor, unitId }],
    });

  it.each(['sales', 'purchasing'])(
    'stores the maximum %s amount and rejects calculated overflow without writing a document',
    async (kind) => {
      const create = kind === 'sales' ? sale : purchase;
      const order = await create(1, MAX_MONEY_MINOR);
      expect(order.grandTotalMinor).toBe(MAX_MONEY_MINOR);
      await expect(create(2, MAX_MONEY_MINOR)).rejects.toThrow('Calculated amount');
      await expect(create(1, MAX_MONEY_MINOR + 1)).rejects.toThrow('Unit amount');
      expect(await prisma.auditEvent.count({ where: { tenantId: context.tenantId } })).toBe(1);
    },
  );

  it('rejects a combined total that does not fit even when individual lines fit', async () => {
    await expect(
      sales.createOrder(context, {
        customerId: partnerId,
        branchId,
        warehouseId,
        lines: [
          { productId, orderedQty: 1, unitPriceMinor: MAX_MONEY_MINOR },
          { productId, orderedQty: 1, unitPriceMinor: 1 },
        ],
      }),
    ).rejects.toThrow('Document');
    await expect(
      purchasing.createOrder(context, {
        supplierId: partnerId,
        branchId,
        warehouseId,
        lines: [
          { productId, orderedQty: 1, unitCostMinor: MAX_MONEY_MINOR },
          { productId, orderedQty: 1, unitCostMinor: 1 },
        ],
      }),
    ).rejects.toThrow('Document');
    expect(await prisma.salesOrder.count({ where: { tenantId: context.tenantId } })).toBe(0);
    expect(await prisma.purchaseOrder.count({ where: { tenantId: context.tenantId } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { tenantId: context.tenantId } })).toBe(0);
  });

  it('rounds decimal sales and purchasing quantities exactly as persisted', async () => {
    expect((await sale(0.285, 100)).subtotalMinor).toBe(29);
    expect((await purchase(0.285, 100)).subtotalMinor).toBe(29);
    const unitId = await carton(0.5);
    await expect(sale(0.333333, 100, unitId)).rejects.toThrow('six decimal');
    await expect(purchase(0.333333, 100, unitId)).rejects.toThrow('six decimal');
  });

  it('reconciles partial supplier bills to source subtotal and historical tax snapshots', async () => {
    const unitId = await carton(3);
    const order = await purchase(1, 100, unitId);
    // Tax calculation is a later work package; this fixture represents an existing tax snapshot.
    await prisma.purchaseOrderLine.update({
      where: { id: order.lines[0].id },
      data: { taxTotalMinor: 7, lineTotalMinor: 107 },
    });
    await prisma.purchaseOrder.update({
      where: { id: order.id },
      data: { taxTotalMinor: 7, grandTotalMinor: 107 },
    });
    await purchasing.submitOrder(context, order.id);
    await purchasing.approveOrder(context, order.id, {});
    const bills = [];
    for (let index = 0; index < 3; index++) {
      const received = await purchasing.receiveOrder(context, order.id, {
        reference: 'RECEIPT-' + index,
        lines: [{ purchaseOrderLineId: order.lines[0].id, receivedQty: 1 }],
      });
      bills.push(
        await purchasing.generateSupplierBillFromReceipt(context, received.receipt.id, {}),
      );
    }
    expect(bills.map((bill) => bill.subtotalMinor)).toEqual([33, 34, 33]);
    expect(bills.map((bill) => bill.taxTotalMinor)).toEqual([2, 3, 2]);
    expect(bills.reduce((sum, bill) => sum + bill.grandTotalMinor, 0)).toBe(107);
    expect(
      bills.flatMap((bill) => bill.lines).reduce((sum, line) => sum + Number(line.quantity), 0),
    ).toBe(3);
  });

  it('reconciles separate customer credits to their invoice without losing a minor unit', async () => {
    const unitId = await carton(3);
    const order = await sale(1, 100, unitId);
    await prisma.salesOrderLine.update({
      where: { id: order.lines[0].id },
      data: { taxTotalMinor: 7, lineTotalMinor: 107 },
    });
    await prisma.salesOrder.update({
      where: { id: order.id },
      data: { taxTotalMinor: 7, grandTotalMinor: 107 },
    });
    await sales.submitOrder(context, order.id);
    await sales.approveOrder(context, order.id, {});
    await inventory.postAdjustment(context, { productId, warehouseId, quantityDelta: 3 });
    await sales.reserveApprovedOrder(context, order.id);
    const { dispatch } = await sales.dispatchReservedOrder(context, order.id, {
      reference: 'DISPATCH',
    });
    const invoice = await sales.generateInvoiceFromDispatch(context, dispatch.id, {});
    const credits = [];
    for (let index = 0; index < 3; index++) {
      const returned = await sales.createCustomerReturn(context, {
        dispatchId: dispatch.id,
        reference: 'RETURN-' + index,
        lines: [{ dispatchLineId: dispatch.lines[0].id, requestedQty: 1 }],
      });
      await sales.receiveCustomerReturn(context, returned.id, {
        lines: [
          { returnLineId: returned.lines[0].id, receivedQty: 1, restockQty: 1, writeOffQty: 0 },
        ],
      });
      credits.push(
        await sales.generateCreditNoteFromReturn(context, returned.id, {
          invoiceId: invoice.id,
          reference: 'CREDIT-' + index,
        }),
      );
    }
    expect(credits.map((credit) => credit.subtotalMinor)).toEqual([33, 34, 33]);
    expect(credits.map((credit) => credit.taxTotalMinor)).toEqual([2, 3, 2]);
    expect(credits.reduce((sum, credit) => sum + credit.grandTotalMinor, 0)).toBe(
      invoice.grandTotalMinor,
    );
  });

  it('serializes competing invoice allocations against a shared order remainder', async () => {
    const unitId = await carton(2);
    const order = await sale(1, 101, unitId);
    // Existing posted partial dispatches isolate invoice allocation from the fulfilment workflow.
    const dispatches = await Promise.all(
      [0, 1].map((index) =>
        prisma.dispatch.create({
          data: {
            tenantId: context.tenantId,
            salesOrderId: order.id,
            warehouseId,
            reference: 'PARTIAL-' + index,
            lines: {
              create: {
                tenantId: context.tenantId,
                salesOrderLineId: order.lines[0].id,
                productId,
                quantity: 1,
              },
            },
          },
        }),
      ),
    );
    const invoices = await Promise.all(
      dispatches.map((dispatch) => sales.generateInvoiceFromDispatch(context, dispatch.id, {})),
    );
    expect(invoices.map((invoice) => invoice.subtotalMinor).sort((a, b) => a - b)).toEqual([
      50, 51,
    ]);
    expect(invoices.reduce((sum, invoice) => sum + invoice.grandTotalMinor, 0)).toBe(101);
  });
});

run('USD-only workspaces (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let tenants: TenantsService;
  beforeAll(async () => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    tenants = new TenantsService(db, new AuditService(db), new PasswordService());
    await seedMarketProfiles(prisma);
    await seedInvitedBetaPlan(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });
  function provision(marketCode?: string, baseCurrency?: string) {
    const suffix = randomUUID();
    return tenants.provisionTenant({
      tenantName: 'Currency QA',
      tenantSlug: suffix,
      adminEmail: suffix + '@currency.test',
      adminDisplayName: 'QA',
      adminPassword: 'currency-qa-password',
      marketCode,
      baseCurrency,
    });
  }
  it('provisions a USD workspace and US display settings without a currency override', async () => {
    const result = await provision();
    expect(result.tenant).toMatchObject({ baseCurrency: 'USD', countryCode: 'US' });
    const settings = await prisma.tenantMarketSettings.findUniqueOrThrow({
      where: { tenantId: result.tenant.id },
    });
    expect(settings).toMatchObject({
      baseCurrency: 'USD',
      locale: 'en-US',
      supportedCurrenciesJson: ['USD'],
    });
    const unit = await prisma.unitOfMeasure.create({
      data: { tenantId: result.tenant.id, code: 'EA', name: 'Each' },
    });
    const product = await prisma.product.create({
      data: {
        tenantId: result.tenant.id,
        sku: 'USD',
        name: 'USD product',
        baseUnitId: unit.id,
        sellingPriceMinor: 12345,
      },
    });
    expect(product).toMatchObject({ currencyCode: 'USD', sellingPriceMinor: 12345 });
  });
  it('refuses non-USD provisioning without creating a workspace', async () => {
    const before = await prisma.tenant.count();
    await expect(provision('US', 'NGN')).rejects.toThrow(BadRequestException);
    await expect(provision('US', 'EUR')).rejects.toThrow(BadRequestException);
    await expect(provision('NG')).rejects.toThrow();
    expect(await prisma.tenant.count()).toBe(before);
    expect(await tenants.listMarketProfiles()).toEqual([
      expect.objectContaining({ code: 'US', defaultCurrency: 'USD' }),
    ]);
  });
  it('refuses non-USD master data and settings while keeping valid USD prices in cents', async () => {
    const result = await provision();
    const context = { tenantId: result.tenant.id, userId: result.admin.id };
    const db = prisma as PrismaService;
    const master = new MasterDataService(db, new AuditService(db));
    const unit = await master.createUnit(context, { code: 'EA', name: 'Each' });
    await expect(
      master.createProduct(context, {
        sku: 'INVALID',
        name: 'Invalid product',
        baseUnitId: unit.id,
        currencyCode: 'NGN',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      master.createBankAccount(context, {
        name: 'Invalid bank',
        currencyCode: 'EUR',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      tenants.updateMarketSettings(context, {
        baseCurrency: 'NGN',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(await prisma.product.count({ where: { tenantId: context.tenantId } })).toBe(0);
    expect(await prisma.bankAccount.count({ where: { tenantId: context.tenantId } })).toBe(0);
    const product = await master.createProduct(context, {
      sku: 'USD',
      name: 'USD product',
      baseUnitId: unit.id,
      sellingPriceMinor: 12345,
    });
    expect(product).toMatchObject({ currencyCode: 'USD', sellingPriceMinor: 12345 });
    expect(
      await prisma.tenant.findUniqueOrThrow({ where: { id: context.tenantId } }),
    ).toMatchObject({ baseCurrency: 'USD' });
  });
});
