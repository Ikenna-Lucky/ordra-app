import { ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { PurchasingService } from '../src/purchasing/purchasing.service';
import { SalesService } from '../src/sales/sales.service';
import { TenantContext } from '../src/tenancy/tenancy.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run.each(['sales', 'purchasing'] as const)('%s order revisions (PostgreSQL)', (kind) => {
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
      data: { name: 'Order revisions QA', slug: randomUUID() },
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
  const edit = (id: string, expectedVersion: number, orderedQty: number) =>
    kind === 'sales'
      ? sales.updateDraftOrder(context, id, {
          expectedVersion,
          lines: [{ productId, orderedQty, unitPriceMinor: 100 }],
        })
      : purchasing.updateDraftOrder(context, id, {
          expectedVersion,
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
  function oneWinner(results: PromiseSettledResult<unknown>[]) {
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const losers = results.filter((result) => result.status === 'rejected');
    expect(losers).toHaveLength(1);
    expect(losers[0].reason).toBeInstanceOf(ConflictException);
  }

  it('rejects a stale edit without replacing lines or recording another audit', async () => {
    const order = await create();
    await edit(order.id, order.version, 3);
    const saved = await read(order.id);
    const auditCount = await audits(order.id);
    await expect(edit(order.id, order.version, 9)).rejects.toBeInstanceOf(ConflictException);
    expect(await read(order.id)).toEqual(saved);
    expect(await audits(order.id)).toBe(auditCount);
    expect(saved.version).toBe(order.version + 1);
  });

  it('keeps exactly one complete line replacement when edits compete', async () => {
    const order = await create();
    oneWinner(
      await Promise.allSettled([
        edit(order.id, order.version, 3),
        edit(order.id, order.version, 7),
      ]),
    );
    const saved = await read(order.id);
    expect(saved.lines).toHaveLength(1);
    const quantity = Number(saved.lines[0].orderedQty);
    expect([3, 7]).toContain(quantity);
    expect(saved.grandTotalMinor).toBe(quantity * 100);
    expect(saved.version).toBe(order.version + 1);
    expect(await audits(order.id)).toBe(2);
  });

  it('does not submit content changed by a competing edit', async () => {
    const order = await create();
    oneWinner(
      await Promise.allSettled([
        edit(order.id, order.version, 5),
        service().submitOrder(context, order.id, { expectedVersion: order.version }),
      ]),
    );
    const saved = await read(order.id);
    expect(saved.version).toBe(order.version + 1);
    expect(Number(saved.lines[0].orderedQty)).toBe(saved.status === 'DRAFT' ? 5 : 1);
    expect(['DRAFT', 'AWAITING_APPROVAL']).toContain(saved.status);
    expect(await audits(order.id)).toBe(2);
  });

  it('submits a revision once when requests arrive together', async () => {
    const order = await create();
    oneWinner(
      await Promise.allSettled(
        Array.from({ length: 2 }, () =>
          service().submitOrder(context, order.id, { expectedVersion: order.version }),
        ),
      ),
    );
    expect(await read(order.id)).toMatchObject({
      version: order.version + 1,
      status: 'AWAITING_APPROVAL',
      approvalStatus: 'PENDING',
    });
    expect(await audits(order.id)).toBe(2);
  });

  it('records one decision when approval and rejection compete', async () => {
    const draft = await create();
    const order = await service().submitOrder(context, draft.id, {
      expectedVersion: draft.version,
    });
    oneWinner(
      await Promise.allSettled([
        service().approveOrder(context, order.id, { expectedVersion: order.version }),
        service().rejectOrder(context, order.id, {
          expectedVersion: order.version,
          decisionNote: 'Review pricing',
        }),
      ]),
    );
    const saved = await read(order.id);
    expect(saved.approvalEvents).toHaveLength(1);
    expect(saved.approvalStatus).toBe(saved.approvalEvents[0].decision);
    expect(saved.version).toBe(order.version + 1);
    expect(await audits(order.id)).toBe(3);
  });

  it('cannot approve and cancel the same pending revision', async () => {
    const draft = await create();
    const order = await service().submitOrder(context, draft.id, {
      expectedVersion: draft.version,
    });
    oneWinner(
      await Promise.allSettled([
        service().approveOrder(context, order.id, { expectedVersion: order.version }),
        service().cancelOrder(context, order.id, { expectedVersion: order.version }),
      ]),
    );
    const saved = await read(order.id);
    expect(['APPROVED', 'CANCELLED']).toContain(saved.status);
    expect(saved.approvalEvents).toHaveLength(saved.status === 'APPROVED' ? 1 : 0);
    expect(saved.version).toBe(order.version + 1);
    expect(await audits(order.id)).toBe(3);
  });

  it('requires another review after a returned order is edited and resubmitted', async () => {
    const draft = await create();
    const firstReview = await service().submitOrder(context, draft.id, {
      expectedVersion: draft.version,
    });
    const returned = await service().returnOrder(context, draft.id, {
      expectedVersion: firstReview.version,
      decisionNote: 'Correct quantity',
    });
    const edited = await edit(draft.id, returned.version, 4);
    const secondReview = await service().submitOrder(context, draft.id, {
      expectedVersion: edited.version,
    });
    await expect(
      service().approveOrder(context, draft.id, { expectedVersion: firstReview.version }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect((await read(draft.id)).approvalEvents).toHaveLength(1);
    const approved = await service().approveOrder(context, draft.id, {
      expectedVersion: secondReview.version,
    });
    expect(approved.status).toBe('APPROVED');
    expect(Number(approved.lines[0].orderedQty)).toBe(4);
    expect((await read(draft.id)).approvalEvents).toHaveLength(2);
  });

  it.each(['edit', 'approve'] as const)(
    'rolls the revision and all %s effects back if audit storage fails',
    async (command) => {
      let order = await create();
      if (command === 'approve')
        order = await service().submitOrder(context, order.id, { expectedVersion: order.version });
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
          command === 'edit'
            ? edit(order.id, order.version, 8)
            : service().approveOrder(context, order.id, { expectedVersion: order.version });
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
