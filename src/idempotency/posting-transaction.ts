import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';

type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

export async function postingTransaction<T>(
  prisma: PrismaService,
  context: TenantContext,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  const request = context.postingRequest;
  if (!request) return prisma.$transaction(operation, options);
  if (request.completed || request.started)
    throw new Error('A posting request must use one business transaction.');
  request.started = true;

  const result = await prisma.$transaction(async (tx) => {
    // Hold the receipt lock until the business result and its response commit together.
    const receipts = await tx.$queryRaw<Array<{ requestHash: string; status: string }>>`
      SELECT "requestHash", "status" FROM "IdempotencyKey"
      WHERE "tenantId" = ${context.tenantId} AND "key" = ${request.key}
      FOR UPDATE
    `;
    if (receipts[0]?.requestHash !== request.requestHash || receipts[0]?.status !== 'IN_PROGRESS') {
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

  request.completed = true;
  return result;
}
