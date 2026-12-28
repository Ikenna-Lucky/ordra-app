import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { setTimeout as wait } from 'node:timers/promises';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';

type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

const MAX_TRIES = 3;

class SaveClashException extends ConflictException {
  constructor() {
    super({
      code: 'SAVE_CLASH',
      message: 'Someone else saved a change at the same time. Nothing was saved. Please try again.',
    });
  }
}

// Prisma reports a clash as P2034, or as a Postgres code when it comes from raw SQL.
function isClash(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const postgresCode = String(error.meta?.code);
  return error.code === 'P2034' || ['40001', '40P01'].includes(postgresCode);
}

async function retryClashes<T>(save: () => Promise<T>): Promise<T> {
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    try {
      return await save();
    } catch (error) {
      if (!isClash(error)) throw error;
      // Short random wait so both saves don't clash again.
      if (attempt < MAX_TRIES) await wait(Math.random() * 100 * attempt);
    }
  }
  throw new SaveClashException();
}

export async function postingTransaction<T>(
  prisma: PrismaService,
  context: TenantContext,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  const request = context.postingRequest;
  if (!request) return retryClashes(() => prisma.$transaction(operation, options));
  if (request.completed || request.started)
    throw new Error('A posting request must use one business transaction.');
  request.started = true;

  const save = () =>
    prisma.$transaction(async (tx) => {
      // Hold the receipt lock until the business result and its response commit together.
      const receipts = await tx.$queryRaw<Array<{ requestHash: string; status: string }>>`
        SELECT "requestHash", "status" FROM "IdempotencyKey"
        WHERE "tenantId" = ${context.tenantId} AND "key" = ${request.key}
        FOR UPDATE
      `;
      if (
        receipts[0]?.requestHash !== request.requestHash ||
        receipts[0]?.status !== 'IN_PROGRESS'
      ) {
        throw new ConflictException('The posting request is no longer available for execution.');
      }
      const value = await operation(tx);
      const responseBody = JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
      await tx.idempotencyKey.update({
        where: { tenantId_key: { tenantId: context.tenantId, key: request.key } },
        data: { status: 'COMPLETED', responseBody: responseBody ?? Prisma.JsonNull },
      });
      return value;
    }, options);

  try {
    const result = await retryClashes(save);
    request.completed = true;
    return result;
  } catch (error) {
    // Nothing was saved, so free the key and let the user try again.
    if (error instanceof SaveClashException) {
      await prisma.idempotencyKey.deleteMany({
        where: { tenantId: context.tenantId, key: request.key, status: 'IN_PROGRESS' },
      });
    }
    throw error;
  }
}
