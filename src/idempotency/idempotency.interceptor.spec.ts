import { ExecutionContext } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lastValueFrom, of, throwError } from 'rxjs';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { REQUIRE_IDEMPOTENCY } from './require-idempotency.decorator';

describe('Workflow request recovery', () => {
  it('does not replay a response after the actor loses a location assignment', async () => {
    const { run } = setup();
    const handler = { handle: jest.fn(() => of({ id: 'movement-1' })) };
    const original = request();
    Object.assign(original.auth, {
      locationAccess: { allLocations: false, branchIds: ['branch'], warehouseIds: ['warehouse'] },
    });
    await run(original, handler);
    const restricted = request();
    Object.assign(restricted.auth, {
      locationAccess: { allLocations: false, branchIds: ['branch'], warehouseIds: [] },
    });
    await expect(run(restricted, handler)).rejects.toThrow('different action');
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });
  const request = () => ({
    headers: { 'idempotency-key': '12345678-1234-1234-1234-123456789abc' },
    auth: { tenantId: 'tenant', userId: 'actor' },
    method: 'POST',
    path: '/api/inventory/adjustments',
    originalUrl: '/api/inventory/adjustments',
    body: { quantity: 2 },
  });
  function setup() {
    let record: Record<string, unknown> | undefined;
    const db = {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        if (record)
          throw new Prisma.PrismaClientKnownRequestError('duplicate', {
            code: 'P2002',
            clientVersion: '6',
          });
        record = { ...data, status: 'IN_PROGRESS' };
        return Promise.resolve(record);
      }),
      findUniqueOrThrow: jest.fn(() => Promise.resolve(record)),
      update: jest.fn(({ data }) => {
        Object.assign(record!, data);
        return Promise.resolve(record);
      }),
    };
    const interceptor = new IdempotencyInterceptor({
      idempotencyKey: db,
    } as unknown as PrismaService);
    const run = (
      req: ReturnType<typeof request>,
      handler: { handle: jest.Mock },
      required = false,
    ) => {
      Reflect.defineMetadata(REQUIRE_IDEMPOTENCY, required, handler.handle);
      return lastValueFrom(
        interceptor.intercept(
          {
            switchToHttp: () => ({ getRequest: () => req }),
            getHandler: () => handler.handle,
            getClass: () => Object,
          } as unknown as ExecutionContext,
          handler,
        ),
      );
    };
    return { db, run };
  }
  it('replays a completed result without executing the stock operation twice', async () => {
    const { run } = setup();
    const handler = { handle: jest.fn(() => of({ id: 'movement-1' })) };
    expect(await run(request(), handler)).toEqual({ id: 'movement-1' });
    expect(await run(request(), handler)).toEqual({ id: 'movement-1' });
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });
  it('rejects changed payloads and actors sharing a key', async () => {
    const { run } = setup();
    const handler = { handle: jest.fn(() => of({ id: 'one' })) };
    await run(request(), handler);
    const changed = request();
    changed.body.quantity = 3;
    await expect(run(changed, handler)).rejects.toThrow('different action');
    const other = request();
    other.auth.userId = 'other';
    await expect(run(other, handler)).rejects.toThrow('different action');
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });
  it('never reruns an unresolved operation after a server failure', async () => {
    const { run } = setup();
    const handler = { handle: jest.fn(() => throwError(() => new Error('connection lost'))) };
    await expect(run(request(), handler)).rejects.toThrow('connection lost');
    await expect(run(request(), handler)).rejects.toThrow('outcome needs verification');
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });
  it('does not report success when a required posting omits its transaction receipt', async () => {
    const { run, db } = setup();
    const handler = { handle: jest.fn(() => of({ id: 'not-transactional' })) };
    await expect(run(request(), handler, true)).rejects.toThrow(
      'did not complete its request receipt',
    );
    expect(db.update).not.toHaveBeenCalled();
    await expect(run(request(), handler, true)).rejects.toThrow('outcome needs verification');
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });
  it('does not rerun a committed operation if saving its response fails', async () => {
    const { run, db } = setup();
    db.update.mockRejectedValueOnce(new Error('database unavailable'));
    const handler = { handle: jest.fn(() => of({ id: 'committed' })) };
    await expect(run(request(), handler)).rejects.toThrow('database unavailable');
    await expect(run(request(), handler)).rejects.toThrow('outcome needs verification');
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });
});
