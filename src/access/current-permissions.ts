import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContext } from '../tenancy/tenancy.service';

export async function currentPermissions(db: Prisma.TransactionClient, context: TenantContext) {
  const member =
    context.membershipId && context.userId
      ? await db.membership.findFirst({
          where: {
            id: context.membershipId,
            tenantId: context.tenantId,
            userId: context.userId,
            status: 'ACTIVE',
            tenant: { status: 'ACTIVE' },
          },
          include: {
            roles: {
              include: { role: { include: { permissions: { include: { permission: true } } } } },
            },
          },
        })
      : null;
  if (!member) throw new ForbiddenException('An active tenant membership is required.');
  return new Set(
    member.roles
      .filter(({ role }) => role.tenantId === context.tenantId)
      .flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key)),
  );
}

export function requirePermissions(keys: Set<string>, ...required: string[]) {
  if (required.some((key) => !keys.has(key))) {
    throw new ForbiddenException('The required source permissions are missing.');
  }
}
