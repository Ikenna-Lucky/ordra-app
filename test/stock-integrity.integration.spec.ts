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

run('Stock adjustments and repeated product lines (PostgreSQL)', () => {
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
      data: { name: 'Stock integrity QA', slug: randomUUID() },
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

  const adjust = (quantityDelta: number) =>
    inventory.postAdjustment(context, { warehouseId, productId, quantityDelta });
  const balance = () =>
    prisma.stockBalance.findUniqueOrThrow({
      where: {
        tenantId_productId_warehouseId: { tenantId: context.tenantId, productId, warehouseId },
      },
    });
  async function seed(onHandQty: number, reservedQty = 0, quarantinedQty = 0) {
    await prisma.stockBalance.create({
      data: {
        tenantId: context.tenantId,
        productId,
        warehouseId,
        onHandQty,
        reservedQty,
        quarantinedQty,
      },
    });
  }
  async function approvedSale(quantities: number[]) {
    const order = await sales.createOrder(context, {
      customerId: partnerId,
      branchId,
      warehouseId,
      lines: quantities.map((orderedQty, index) => ({
        productId,
        orderedQty,
        unitPriceMinor: 100 + index,
      })),
    });
    await prisma.salesOrder.update({
      where: { id: order.id },
      data: { status: 'APPROVED', approvalStatus: 'APPROVED' },
    });
    return order;
  }

  it.each([false, true])(
    'preserves simultaneous adjustments when a balance already exists: %s',
    async (existing) => {
      if (existing) await seed(10);
      await Promise.all(Array.from({ length: 8 }, () => adjust(0.125)));
      expect((await balance()).onHandQty.toString()).toBe(existing ? '11' : '1');
      const movements = await prisma.stockMovement.findMany({
        where: { tenantId: context.tenantId },
      });
      expect(movements).toHaveLength(8);
      expect(movements.every((movement) => movement.quantityDelta.toString() === '0.125')).toBe(
        true,
      );
      expect(
        await prisma.auditEvent.count({
          where: { tenantId: context.tenantId, action: 'STOCK_ADJUSTMENT_POSTED' },
        }),
      ).toBe(8);
    },
  );

  describe('stock counts', () => {
    const openCount = () =>
      inventory.createStockCount(context, {
        reference: `COUNT-${randomUUID()}`,
        warehouseId,
        productIds: [productId],
      });
    type Count = Awaited<ReturnType<typeof openCount>>;
    const record = (count: Count, physicalQty: number) =>
      inventory.recordStockCountLine(context, count.id, count.lines[0].id, { physicalQty });
    async function approve(count: Count) {
      await inventory.submitStockCount(context, count.id);
      await inventory.postStockCount(context, count.id);
    }

    it('does not remove stock twice when it moves before the number is entered', async () => {
      await seed(10);
      const count = await openCount();
      await adjust(-3);
      const line = await record(count, 7);
      expect(Number(line.systemQtySnapshot)).toBe(7);
      expect(Number(line.varianceQty)).toBe(0);
      await approve(count);
      expect(Number((await balance()).onHandQty)).toBe(7);
      expect(await prisma.stockMovement.count({ where: { sourceId: count.id } })).toBe(0);
    });

    it('keeps stock movements made after the number is entered', async () => {
      await seed(10);
      const count = await openCount();
      await record(count, 9);
      await adjust(-3);
      await approve(count);
      expect(Number((await balance()).onHandQty)).toBe(6);
    });

    it('uses the latest stock when a number is entered again', async () => {
      await seed(10);
      const count = await openCount();
      await record(count, 9);
      await adjust(5);
      const line = await record(count, 14);
      expect(Number(line.varianceQty)).toBe(-1);
      await approve(count);
      expect(Number((await balance()).onHandQty)).toBe(14);
    });

    it('counts a product that had no stock when the count was opened', async () => {
      const count = await openCount();
      await adjust(4);
      await record(count, 5);
      await approve(count);
      expect(Number((await balance()).onHandQty)).toBe(5);
    });
  });

  it('does not consume reserved or quarantined stock, including simultaneous reductions', async () => {
    await seed(10, 4, 3);
    const results = await Promise.allSettled([adjust(-2), adjust(-2)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect((await balance()).onHandQty.toString()).toBe('8');
    expect(await prisma.stockMovement.count({ where: { tenantId: context.tenantId } })).toBe(1);
    await expect(adjust(-2)).rejects.toThrow('reserved or quarantined');
    await adjust(-1);
    expect((await balance()).onHandQty.toString()).toBe('7');
    await expect(adjust(-0.000001)).rejects.toThrow('reserved or quarantined');
  });

  it('rejects negative first adjustments and quantities that would be rounded by storage', async () => {
    await expect(adjust(-1)).rejects.toThrow('negative');
    expect(await prisma.stockBalance.count({ where: { tenantId: context.tenantId } })).toBe(0);
    for (const quantity of [0.0000001, Infinity, NaN]) {
      await expect(adjust(quantity)).rejects.toThrow('six decimal places');
    }
    await expect(adjust(0)).rejects.toThrow('cannot be zero');
    expect(await prisma.stockMovement.count({ where: { tenantId: context.tenantId } })).toBe(0);
  });

  it('rolls balance and movement changes back when the audit write fails', async () => {
    await seed(5);
    await prisma.$executeRawUnsafe(`CREATE FUNCTION qa_reject_adjustment_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."tenantId" = '${context.tenantId}' AND NEW."action" = 'STOCK_ADJUSTMENT_POSTED' THEN
          RAISE EXCEPTION 'qa adjustment audit failure';
        END IF;
        RETURN NEW;
      END; $$;`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER qa_reject_adjustment_audit_before_insert
      BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION qa_reject_adjustment_audit();`);
    try {
      await expect(adjust(2)).rejects.toThrow('qa adjustment audit failure');
      expect((await balance()).onHandQty.toString()).toBe('5');
      expect(await prisma.stockMovement.count({ where: { tenantId: context.tenantId } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP TRIGGER qa_reject_adjustment_audit_before_insert ON "AuditEvent"',
      );
      await prisma.$executeRawUnsafe('DROP FUNCTION qa_reject_adjustment_audit()');
    }
  });

  it('reserves repeated product lines together and dispatches each line without losing quantities', async () => {
    await seed(10);
    const order = await approvedSale([3, 4]);
    const reserved = await sales.reserveApprovedOrder(context, order.id);
    expect(reserved.shortages).toEqual([]);
    expect(reserved.reservations).toHaveLength(2);
    expect((await balance()).reservedQty.toString()).toBe('7');
    const dispatched = await sales.dispatchReservedOrder(context, order.id, {
      reference: 'REPEATED-DISPATCH',
    });
    expect(dispatched.dispatch.lines).toHaveLength(2);
    expect((await balance()).onHandQty.toString()).toBe('3');
    expect((await balance()).reservedQty.toString()).toBe('0');
    expect(dispatched.order.lines.map((line) => line.dispatchedQty.toNumber()).sort()).toEqual([
      3, 4,
    ]);
  });

  it('reports combined shortages for repeated products without reserving part of the order', async () => {
    await seed(10, 1, 2);
    const order = await approvedSale([4, 4]);
    const result = await sales.reserveApprovedOrder(context, order.id);
    expect(result.order.reservationStatus).toBe('SHORTAGE');
    expect(result.shortages).toHaveLength(1);
    expect(result.shortages[0]).toMatchObject({ requiredQty: '4', availableQty: '3' });
    expect((await balance()).reservedQty.toString()).toBe('1');
    expect(await prisma.stockReservation.count({ where: { tenantId: context.tenantId } })).toBe(0);
    await adjust(1);
    const retried = await sales.reserveApprovedOrder(context, order.id);
    expect(retried.reservations).toHaveLength(2);
    expect((await balance()).reservedQty.toString()).toBe('9');
  });

  it('never oversells when two orders reserve the same remaining units concurrently', async () => {
    await seed(5);
    const orders = [await approvedSale([3]), await approvedSale([3])];
    await Promise.allSettled(orders.map((order) => sales.reserveApprovedOrder(context, order.id)));
    expect((await balance()).reservedQty.toString()).toBe('3');
    expect(await prisma.stockReservation.count({ where: { tenantId: context.tenantId } })).toBe(1);
  });

  it('keeps the balance valid when a reduction races a reservation', async () => {
    await seed(5);
    const order = await approvedSale([4]);
    const results = await Promise.allSettled([
      adjust(-2),
      sales.reserveApprovedOrder(context, order.id),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    const current = await balance();
    expect(current.onHandQty.gte(current.reservedQty.plus(current.quarantinedQty))).toBe(true);
    const movements = await prisma.stockMovement.aggregate({
      where: {
        tenantId: context.tenantId,
        movementType: 'ADJUSTMENT',
      },
      _sum: { quantityDelta: true },
    });
    expect(current.onHandQty.toNumber()).toBe(5 + (movements._sum.quantityDelta?.toNumber() ?? 0));
    const reservations = await prisma.stockReservation.aggregate({
      where: {
        tenantId: context.tenantId,
      },
      _sum: { quantity: true },
    });
    expect(current.reservedQty.toString()).toBe(reservations._sum.quantity?.toString() ?? '0');
  });

  it('budgets repeated product lines in base units when one line uses boxes', async () => {
    await seed(10);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    const box = await prisma.unitOfMeasure.create({
      data: { tenantId: context.tenantId, code: 'BOX', name: 'Box' },
    });
    await prisma.productUnitConversion.create({
      data: {
        tenantId: context.tenantId,
        productId,
        fromUnitId: box.id,
        toUnitId: product.baseUnitId,
        factor: 6,
      },
    });
    const order = await sales.createOrder(context, {
      customerId: partnerId,
      branchId,
      warehouseId,
      lines: [
        { productId, unitId: box.id, orderedQty: 1, unitPriceMinor: 600 },
        { productId, orderedQty: 4, unitPriceMinor: 100 },
      ],
    });
    await prisma.salesOrder.update({
      where: { id: order.id },
      data: { status: 'APPROVED', approvalStatus: 'APPROVED' },
    });
    const result = await sales.reserveApprovedOrder(context, order.id);
    expect(
      result.reservations.map((reservation) => reservation.quantity.toNumber()).sort(),
    ).toEqual([4, 6]);
    expect((await balance()).reservedQty.toString()).toBe('10');
  });

  it('does not post an adjustment into an unassigned warehouse', async () => {
    const restricted = {
      ...context,
      locationAccess: { allLocations: false, branchIds: [branchId], warehouseIds: [] },
    };
    await expect(
      inventory.postAdjustment(restricted, { productId, warehouseId, quantityDelta: 1 }),
    ).rejects.toThrow('Warehouse not found');
    expect(await prisma.stockBalance.count({ where: { tenantId: context.tenantId } })).toBe(0);
    expect(await prisma.stockMovement.count({ where: { tenantId: context.tenantId } })).toBe(0);
  });

  it('receives repeated purchase products into one balance while preserving separate receipt lines', async () => {
    const order = await purchasing.createOrder(context, {
      supplierId: partnerId,
      branchId,
      warehouseId,
      lines: [
        { productId, orderedQty: 2, unitCostMinor: 100 },
        { productId, orderedQty: 3, unitCostMinor: 120 },
      ],
    });
    await prisma.purchaseOrder.update({
      where: { id: order.id },
      data: { status: 'APPROVED', approvalStatus: 'APPROVED' },
    });
    const received = await purchasing.receiveOrder(context, order.id, {
      reference: 'REPEATED-RECEIPT',
      lines: order.lines.map((line) => ({
        purchaseOrderLineId: line.id,
        receivedQty: line.baseQty.toNumber(),
      })),
    });
    expect(received.receipt.lines).toHaveLength(2);
    expect((await balance()).onHandQty.toString()).toBe('5');
    expect(
      await prisma.stockMovement.count({
        where: { tenantId: context.tenantId, movementType: 'RECEIPT' },
      }),
    ).toBe(2);
  });
});
