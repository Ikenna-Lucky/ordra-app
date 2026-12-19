import { BadRequestException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { PurchasingService } from '../src/purchasing/purchasing.service';
import { SalesService } from '../src/sales/sales.service';
import { TenantContext } from '../src/tenancy/tenancy.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run.each(['sales', 'purchasing'] as const)('%s order workflow (PostgreSQL)', (kind) => {
  let prisma: PrismaClient;
  let sales: SalesService;
  let purchasing: PurchasingService;
  let context: TenantContext;
  let branchId: string;
  let warehouseId: string;
  let productId: string;
  let partnerId: string;

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    const finance = new FinanceService(db);
    sales = new SalesService(db, finance);
    purchasing = new PurchasingService(db, finance);
  });
  beforeEach(async () => {
    const tenant = await prisma.tenant.create({
      data: { name: 'Order workflow QA', slug: randomUUID() },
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

  const service = () => (kind === 'sales' ? sales : purchasing);
  const create = () =>
    kind === 'sales'
      ? sales.createOrder(context, {
          customerId: partnerId,
          branchId,
          warehouseId,
          lines: [{ productId, orderedQty: 1, unitPriceMinor: 100 }],
        })
      : purchasing.createOrder(context, {
          supplierId: partnerId,
          branchId,
          warehouseId,
          lines: [{ productId, orderedQty: 1, unitCostMinor: 100 }],
        });
  const edit = (id: string, orderedQty: number) =>
    kind === 'sales'
      ? sales.updateDraftOrder(context, id, {
          lines: [{ productId, orderedQty, unitPriceMinor: 100 }],
        })
      : purchasing.updateDraftOrder(context, id, {
          lines: [{ productId, orderedQty, unitCostMinor: 100 }],
        });
  const read = (id: string) =>
    kind === 'sales'
      ? prisma.salesOrder.findUniqueOrThrow({
          where: { id },
          include: { lines: true, approvalEvents: true },
        })
      : prisma.purchaseOrder.findUniqueOrThrow({
          where: { id },
          include: { lines: true, approvalEvents: true },
        });
  const audits = (id: string) =>
    prisma.auditEvent.count({ where: { tenantId: context.tenantId, entityId: id } });
  it('accepts successive draft edits without a revision number', async () => {
    const order = await create();
    await edit(order.id, 3);
    await edit(order.id, 9);
    const saved = await read(order.id);
    expect(saved.lines).toHaveLength(1);
    expect(Number(saved.lines[0].orderedQty)).toBe(9);
    expect(saved.grandTotalMinor).toBe(900);
    expect(await audits(order.id)).toBe(3);
  });

  it('returns, edits, resubmits and approves without revision numbers', async () => {
    const order = await create();
    await service().submitOrder(context, order.id);
    await service().returnOrder(context, order.id, { decisionNote: 'Correct quantity' });
    await edit(order.id, 4);
    await service().submitOrder(context, order.id);
    const approved = await service().approveOrder(context, order.id, {});
    expect(approved.status).toBe('APPROVED');
    expect(Number(approved.lines[0].orderedQty)).toBe(4);
    expect((await read(order.id)).approvalEvents).toHaveLength(2);
  });

  it('still enforces draft and pending approval states', async () => {
    const order = await create();
    await expect(service().approveOrder(context, order.id, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await service().submitOrder(context, order.id);
    await expect(edit(order.id, 4)).rejects.toBeInstanceOf(BadRequestException);
    await service().cancelOrder(context, order.id);
    await expect(service().approveOrder(context, order.id, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it.each(['edit', 'approve'] as const)(
    'rolls all %s effects back if audit storage fails',
    async (command) => {
      let order = await create();
      if (command === 'approve') order = await service().submitOrder(context, order.id);
      const before = await read(order.id);
      const beforeAudits = await audits(order.id);
      await prisma.$executeRawUnsafe(`CREATE FUNCTION qa_reject_order_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."tenantId" = '${context.tenantId}' THEN RAISE EXCEPTION 'qa order audit failure'; END IF;
        RETURN NEW;
      END; $$;`);
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER qa_reject_order_audit_before_insert BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION qa_reject_order_audit();`,
      );
      try {
        const result =
          command === 'edit' ? edit(order.id, 8) : service().approveOrder(context, order.id, {});
        await expect(result).rejects.toThrow('qa order audit failure');
        expect(await read(order.id)).toEqual(before);
        expect(await audits(order.id)).toBe(beforeAudits);
      } finally {
        await prisma.$executeRawUnsafe(
          'DROP TRIGGER qa_reject_order_audit_before_insert ON "AuditEvent"',
        );
        await prisma.$executeRawUnsafe('DROP FUNCTION qa_reject_order_audit()');
      }
    },
  );
});
