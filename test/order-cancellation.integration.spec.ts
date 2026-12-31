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

run('Cancelling approved orders (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let inventory: InventoryService;
  let purchasing: PurchasingService;
  let sales: SalesService;
  const reason = { reason: 'Customer changed their mind' };

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    const finance = new FinanceService(db);
    inventory = new InventoryService(db, new AuditService(db));
    purchasing = new PurchasingService(db, finance);
    sales = new SalesService(db, finance);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function shop() {
    const { id: tenantId } = await prisma.tenant.create({
      data: { name: 'Cancellation QA', slug: randomUUID() },
    });
    const context = {
      tenantId,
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
    await inventory.postAdjustment(context, {
      productId: product.id,
      warehouseId: warehouse.id,
      quantityDelta: 10,
    });
    const place = { branchId: branch.id, warehouseId: warehouse.id };

    async function sale(quantities: number[]) {
      const order = await sales.createOrder(context, {
        customerId: partner.id,
        ...place,
        lines: quantities.map((orderedQty) => ({
          productId: product.id,
          orderedQty,
          unitPriceMinor: 100,
        })),
      });
      await sales.submitOrder(context, order.id);
      return sales.approveOrder(context, order.id, {});
    }
    async function purchase(orderedQty: number) {
      const order = await purchasing.createOrder(context, {
        supplierId: partner.id,
        ...place,
        lines: [{ productId: product.id, orderedQty, unitCostMinor: 100 }],
      });
      await purchasing.submitOrder(context, order.id);
      return purchasing.approveOrder(context, order.id, {});
    }
    const stock = async () => {
      const balance = await prisma.stockBalance.findFirstOrThrow({ where: { tenantId } });
      return [Number(balance.onHandQty), Number(balance.reservedQty)];
    };
    const audits = (action: string) => prisma.auditEvent.count({ where: { tenantId, action } });
    return { context, sale, purchase, stock, audits };
  }

  it('cancels a reserved order and frees all its stock', async () => {
    const { context, sale, stock, audits } = await shop();
    const order = await sale([3, 2]);
    await sales.reserveApprovedOrder(context, order.id);
    expect(await stock()).toEqual([10, 5]);

    const cancelled = await sales.cancelOrder(context, order.id, reason);
    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      reservationStatus: 'RELEASED',
      cancelReason: reason.reason,
      cancelledAt: expect.any(Date) as Date,
    });
    expect(cancelled.lines.map((line) => Number(line.cancelledQty)).sort()).toEqual([2, 3]);
    expect(cancelled.lines.map((line) => Number(line.reservedQty))).toEqual([0, 0]);
    expect(await stock()).toEqual([10, 0]);
    expect(
      await prisma.stockReservation.count({
        where: { tenantId: context.tenantId, status: 'RELEASED' },
      }),
    ).toBe(2);
    expect(await audits('SALES_ORDER_CANCELLED')).toBe(1);

    await expect(sales.cancelOrder(context, order.id, reason)).rejects.toThrow('nothing left');
    await expect(sales.reserveApprovedOrder(context, order.id)).rejects.toThrow('approved');
    await expect(
      sales.dispatchReservedOrder(context, order.id, { reference: 'D' }),
    ).rejects.toThrow('approved');
  });

  it('cancels an approved order that never had stock set aside', async () => {
    const { context, sale, stock } = await shop();
    const order = await sale([50]);
    await sales.reserveApprovedOrder(context, order.id);
    expect(await sales.cancelOrder(context, order.id, reason)).toMatchObject({
      status: 'CANCELLED',
      reservationStatus: 'NOT_RESERVED',
    });
    expect(await stock()).toEqual([10, 0]);
  });

  it('releases only what is still set aside', async () => {
    const { context, sale, stock } = await shop();
    const order = await sale([4]);
    const { reservations } = await sales.reserveApprovedOrder(context, order.id);
    await inventory.releaseReservation(context, reservations[0].id, { quantity: 1 });
    const other = await sale([2]);
    await sales.reserveApprovedOrder(context, other.id);
    expect(await stock()).toEqual([10, 5]);
    await sales.cancelOrder(context, order.id, reason);
    expect(await stock()).toEqual([10, 2]);
  });

  it('cancels only the rest when part was already sent', async () => {
    const { context, sale, stock } = await shop();
    const order = await sale([3, 2]);
    await sales.reserveApprovedOrder(context, order.id);
    // Hold the second line back, so the dispatch sends only the first one.
    const [first, second] = [...order.lines].sort(
      (a, b) => Number(b.orderedQty) - Number(a.orderedQty),
    );
    await prisma.salesOrderLine.update({ where: { id: second.id }, data: { reservedQty: 0 } });
    const { dispatch } = await sales.dispatchReservedOrder(context, order.id, { reference: 'D' });
    await prisma.salesOrderLine.update({ where: { id: second.id }, data: { reservedQty: 2 } });
    expect(await stock()).toEqual([7, 2]);

    const updated = await sales.cancelOrder(context, order.id, reason);
    expect(updated).toMatchObject({ status: 'FULFILLED', reservationStatus: 'RELEASED' });
    const cancelled = new Map(updated.lines.map((line) => [line.id, Number(line.cancelledQty)]));
    expect([cancelled.get(first.id), cancelled.get(second.id)]).toEqual([0, 2]);
    expect(await stock()).toEqual([7, 0]);
    expect(await sales.generateInvoiceFromDispatch(context, dispatch.id, {})).toMatchObject({
      grandTotalMinor: 300,
    });
  });

  it('cancels a purchase order when nothing arrived', async () => {
    const { context, purchase, stock } = await shop();
    const order = await purchase(5);
    expect(await purchasing.cancelOrder(context, order.id, reason)).toMatchObject({
      status: 'CANCELLED',
      cancelReason: reason.reason,
    });
    expect(await stock()).toEqual([10, 0]);
    await expect(purchasing.cancelOrder(context, order.id, reason)).rejects.toThrow('nothing left');
  });

  it('closes the rest of a purchase order and still bills what arrived', async () => {
    const { context, purchase, stock, audits } = await shop();
    const order = await purchase(5);
    const receive = (reference: string) =>
      purchasing.receiveOrder(context, order.id, {
        reference,
        lines: [{ purchaseOrderLineId: order.lines[0].id, receivedQty: 2 }],
      });
    const { receipt } = await receive('G1');
    const closed = await purchasing.cancelOrder(context, order.id, reason);
    expect(closed).toMatchObject({ status: 'CLOSED', approvalStatus: 'APPROVED' });
    expect(Number(closed.lines[0].cancelledQty)).toBe(3);
    expect(await stock()).toEqual([12, 0]);
    expect(await audits('PURCHASE_ORDER_CLOSED')).toBe(1);
    await expect(receive('G2')).rejects.toThrow('approved');
    expect(await purchasing.generateSupplierBillFromReceipt(context, receipt.id, {})).toMatchObject(
      { grandTotalMinor: 200 },
    );
  });

  it('asks for a reason once an order is approved, but not before', async () => {
    const { context, sale, purchase, stock } = await shop();
    const order = await sale([1]);
    await sales.reserveApprovedOrder(context, order.id);
    await expect(sales.cancelOrder(context, order.id, {})).rejects.toThrow('reason');
    expect(await stock()).toEqual([10, 1]);
    const bought = await purchase(1);
    await expect(purchasing.cancelOrder(context, bought.id, { reason: '' })).rejects.toThrow(
      'reason',
    );
    const draft = await sales.createOrder(context, {
      customerId: order.customerId,
      branchId: order.branchId,
      warehouseId: order.warehouseId,
      lines: [{ productId: order.lines[0].productId, orderedQty: 1, unitPriceMinor: 100 }],
    });
    expect(await sales.cancelOrder(context, draft.id)).toMatchObject({ status: 'CANCELLED' });
  });

  it('keeps the stock right when a dispatch and a cancel arrive together', async () => {
    const { context, sale, stock } = await shop();
    const order = await sale([3]);
    await sales.reserveApprovedOrder(context, order.id);
    const results = await Promise.allSettled([
      sales.cancelOrder(context, order.id, reason),
      sales.dispatchReservedOrder(context, order.id, { reference: 'D' }),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(await stock()).toEqual([results[0].status === 'fulfilled' ? 10 : 7, 0]);
  });

  it("does not cancel another workspace's order", async () => {
    const { sale } = await shop();
    const other = await shop();
    const order = await sale([1]);
    await expect(sales.cancelOrder(other.context, order.id, reason)).rejects.toThrow('not found');
  });
});
