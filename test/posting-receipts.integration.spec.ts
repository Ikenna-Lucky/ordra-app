import { ExecutionContext } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { defer, lastValueFrom } from 'rxjs';
import { AuditService } from '../src/audit/audit.service';
import { AuthenticatedRequest } from '../src/auth/auth.types';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { IdempotencyInterceptor } from '../src/idempotency/idempotency.interceptor';
import { postingTransaction } from '../src/idempotency/posting-transaction';
import { REQUIRE_IDEMPOTENCY } from '../src/idempotency/require-idempotency.decorator';
import { InventoryService } from '../src/inventory/inventory.service';
import { tenantContextFromRequest } from '../src/tenancy/request-context';
import { TenantContext } from '../src/tenancy/tenancy.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Posting receipts and business commits (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let db: PrismaService;
  let context: TenantContext;
  let userId: string;
  let inventory: InventoryService;
  let finance: FinanceService;
  let warehouseId: string;
  let productId: string;

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    db = prisma as PrismaService;
    inventory = new InventoryService(db, new AuditService(db));
    finance = new FinanceService(db);
  });
  beforeEach(async () => {
    const tenant = await prisma.tenant.create({
      data: { name: 'Atomic receipts QA', slug: randomUUID() },
    });
    userId = (
      await prisma.user.create({
        data: { email: randomUUID() + '@receipts.test', displayName: 'QA operator' },
      })
    ).id;
    context = {
      tenantId: tenant.id,
      userId,
      locationAccess: { allLocations: true, branchIds: [], warehouseIds: [] },
    };
    const branch = await prisma.branch.create({
      data: { tenantId: tenant.id, code: 'A', name: 'A' },
    });
    warehouseId = (
      await prisma.warehouse.create({
        data: { tenantId: tenant.id, branchId: branch.id, code: 'A1', name: 'A1' },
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
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  function request(key: string, path = '/api/inventory/adjustments') {
    return {
      headers: { 'idempotency-key': key },
      auth: { ...context, sessionId: 'qa', membershipId: 'qa', userId },
      method: 'POST',
      path,
      originalUrl: path,
      body: path.endsWith('/adjustments') ? { warehouseId, productId, quantityDelta: 2 } : {},
    } as unknown as AuthenticatedRequest;
  }
  function execute(
    req: AuthenticatedRequest,
    action: (ctx: TenantContext) => Promise<unknown>,
  ): Promise<unknown> {
    const handler = { handle: jest.fn(() => defer(() => action(tenantContextFromRequest(req)))) };
    Reflect.defineMetadata(REQUIRE_IDEMPOTENCY, true, handler.handle);
    return lastValueFrom(
      new IdempotencyInterceptor(db).intercept(
        {
          switchToHttp: () => ({ getRequest: () => req }),
          getHandler: () => handler.handle,
          getClass: () => Object,
        } as unknown as ExecutionContext,
        handler,
      ),
    );
  }
  const receipt = (key: string) =>
    prisma.idempotencyKey.findUniqueOrThrow({
      where: { tenantId_key: { tenantId: context.tenantId, key } },
    });
  const adjust = (ctx: TenantContext) =>
    inventory.postAdjustment(ctx, { warehouseId, productId, quantityDelta: 2 });

  it('recovers a lost response after the stock result has committed, even with a new interceptor', async () => {
    const key = randomUUID();
    let businessCalls = 0;
    await expect(
      execute(request(key), async (ctx) => {
        businessCalls++;
        await adjust(ctx);
        throw new Error('response connection lost after commit');
      }),
    ).rejects.toThrow('response connection lost');
    const saved = await receipt(key);
    expect(saved.status).toBe('COMPLETED');
    expect(
      await execute(request(key), () => {
        businessCalls++;
        return Promise.reject(new Error('must not rerun'));
      }),
    ).toEqual(saved.responseBody);
    expect(businessCalls).toBe(1);
    expect(await prisma.stockMovement.count({ where: { tenantId: context.tenantId } })).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { tenantId: context.tenantId, action: 'STOCK_ADJUSTMENT_POSTED' },
      }),
    ).toBe(1);
  });

  it('recovers a committed result when the database commit acknowledgement is lost', async () => {
    const key = randomUUID();
    const uncertainDb = {
      $transaction: async (operation: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        await db.$transaction(operation);
        throw new Error('commit acknowledgement lost');
      },
    } as unknown as PrismaService;
    const uncertainInventory = new InventoryService(uncertainDb, new AuditService(db));
    await expect(
      execute(request(key), (ctx) =>
        uncertainInventory.postAdjustment(ctx, { warehouseId, productId, quantityDelta: 2 }),
      ),
    ).rejects.toThrow('commit acknowledgement lost');
    const saved = await receipt(key);
    expect(saved.status).toBe('COMPLETED');
    expect(await execute(request(key), adjust)).toEqual(saved.responseBody);
    expect(await prisma.stockMovement.count({ where: { tenantId: context.tenantId } })).toBe(1);
  });

  it('rolls a journal posting and its audit back if receipt completion fails', async () => {
    const key = randomUUID();
    const period = await prisma.accountingPeriod.create({
      data: {
        tenantId: context.tenantId,
        name: 'QA',
        periodStart: new Date('2026-01-01'),
        periodEnd: new Date('2026-12-31'),
      },
    });
    const debit = await prisma.chartAccount.create({
      data: { tenantId: context.tenantId, code: '1000', name: 'Cash', accountType: 'ASSET' },
    });
    const credit = await prisma.chartAccount.create({
      data: { tenantId: context.tenantId, code: '3000', name: 'Capital', accountType: 'EQUITY' },
    });
    const journal = await prisma.journal.create({
      data: {
        tenantId: context.tenantId,
        reference: 'QA',
        journalDate: new Date('2026-11-20'),
        periodId: period.id,
        lines: {
          create: [
            { tenantId: context.tenantId, accountId: debit.id, debitMinor: 1200, creditMinor: 0 },
            { tenantId: context.tenantId, accountId: credit.id, debitMinor: 0, creditMinor: 1200 },
          ],
        },
      },
    });
    await prisma.$executeRawUnsafe(`CREATE FUNCTION qa_atomic_receipt_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW."key" = '${key}' AND NEW."status" = 'COMPLETED' THEN RAISE EXCEPTION 'qa atomic receipt failure'; END IF; RETURN NEW; END; $$;`);
    await prisma.$executeRawUnsafe(
      'CREATE TRIGGER qa_atomic_receipt_failure_before_update BEFORE UPDATE ON "IdempotencyKey" FOR EACH ROW EXECUTE FUNCTION qa_atomic_receipt_failure()',
    );
    try {
      await expect(
        execute(request(key, '/api/finance/journals/' + journal.id + '/post'), (ctx) =>
          finance.postJournal(ctx, journal.id),
        ),
      ).rejects.toThrow('qa atomic receipt failure');
      expect(await prisma.journal.findUniqueOrThrow({ where: { id: journal.id } })).toEqual(
        journal,
      );
      expect(await prisma.auditEvent.count({ where: { tenantId: context.tenantId } })).toBe(0);
      expect((await receipt(key)).status).toBe('IN_PROGRESS');
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP TRIGGER qa_atomic_receipt_failure_before_update ON "IdempotencyKey"',
      );
      await prisma.$executeRawUnsafe('DROP FUNCTION qa_atomic_receipt_failure()');
    }
    const posted = await execute(
      request(randomUUID(), '/api/finance/journals/' + journal.id + '/post'),
      (ctx) => finance.postJournal(ctx, journal.id),
    );
    expect(posted).toMatchObject({ id: journal.id, status: 'POSTED' });
  });

  it('keeps pre-transaction failures blocked instead of guessing that an old key is safe', async () => {
    const key = randomUUID();
    await expect(
      execute(request(key), () => Promise.reject(new Error('process stopped before transaction'))),
    ).rejects.toThrow('process stopped');
    await expect(execute(request(key), adjust)).rejects.toThrow('outcome needs verification');
    expect(await prisma.stockMovement.count({ where: { tenantId: context.tenantId } })).toBe(0);
  });

  describe('when two people save at once', () => {
    const where = () => ({
      tenantId_productId_warehouseId: { tenantId: context.tenantId, productId, warehouseId },
    });
    const onHand = async () =>
      Number((await prisma.stockBalance.findUniqueOrThrow({ where: where() })).onHandQty);

    beforeEach(async () => {
      await prisma.stockBalance.create({
        data: { tenantId: context.tenantId, warehouseId, productId, onHandQty: 10 },
      });
    });

    // Adds 2 to stock, while someone else saves first on the given number of tries.
    function addStock(clashes: number, lockRow = false) {
      const tries = { count: 0 };
      const action = (ctx: TenantContext) =>
        postingTransaction(
          db,
          ctx,
          async (tx) => {
            tries.count++;
            await tx.stockBalance.findUniqueOrThrow({ where: where() });
            if (tries.count <= clashes) {
              await prisma.stockBalance.update({
                where: where(),
                data: { onHandQty: { increment: 1 } },
              });
            }
            if (lockRow) {
              await tx.$queryRaw`SELECT "id" FROM "StockBalance"
                WHERE "tenantId" = ${context.tenantId} FOR UPDATE`;
            }
            await tx.stockBalance.update({
              where: where(),
              data: { onHandQty: { increment: 2 } },
            });
            return { saved: true };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      return { action, tries };
    }

    it.each([false, true])('tries again and saves once (row locked: %s)', async (lockRow) => {
      const key = randomUUID();
      const { action, tries } = addStock(1, lockRow);
      expect(await execute(request(key), action)).toEqual({ saved: true });
      expect(tries.count).toBe(2);
      expect(await onHand()).toBe(13);
      expect((await receipt(key)).status).toBe('COMPLETED');
    });

    it('asks the user to try again when it keeps clashing, and lets them', async () => {
      const key = randomUUID();
      const { action, tries } = addStock(3);
      await expect(execute(request(key), action)).rejects.toMatchObject({
        status: 409,
        response: { code: 'SAVE_CLASH' },
      });
      expect(tries.count).toBe(3);
      expect(await onHand()).toBe(13);

      expect(await execute(request(key), action)).toEqual({ saved: true });
      expect(await onHand()).toBe(15);
    });

    it('does not repeat a save that failed for another reason', async () => {
      const key = randomUUID();
      let tries = 0;
      await expect(
        execute(request(key), (ctx) =>
          postingTransaction(db, ctx, () => {
            tries++;
            return Promise.reject(new Error('not a clash'));
          }),
        ),
      ).rejects.toThrow('not a clash');
      expect(tries).toBe(1);
      expect((await receipt(key)).status).toBe('IN_PROGRESS');
    });
  });
});
