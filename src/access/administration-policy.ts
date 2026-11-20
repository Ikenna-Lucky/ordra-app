import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContext } from '../tenancy/tenancy.service';

const administratorPermissions = [
  'identity.members.manage',
  'access.roles.manage',
  'locations.all',
];

export async function administrationPermissions(
  tx: Prisma.TransactionClient,
  context: TenantContext,
  requiredPermission: string,
) {
  // Lock before reading permissions so concurrent changes cannot leave the tenant without an admin.
  await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${context.tenantId} FOR UPDATE`;
  const actor =
    context.membershipId && context.userId
      ? await tx.membership.findFirst({
          where: {
            id: context.membershipId,
            userId: context.userId,
            tenantId: context.tenantId,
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
  const permissions = new Set(
    actor?.roles
      .filter(({ role }) => role.tenantId === context.tenantId)
      .flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key)) ?? [],
  );
  if (!permissions.has(requiredPermission) || !permissions.has('locations.all')) {
    throw new ForbiddenException(
      'Your current permissions do not allow this administration change.',
    );
  }
  return permissions;
}

export function assertDelegable(permissions: Set<string>, requested: string[]) {
  if (requested.some((key) => !permissions.has(key))) {
    throw new ForbiddenException('You cannot manage permissions you do not hold.');
  }
}

export async function assertAdministratorRemains(tx: Prisma.TransactionClient, tenantId: string) {
  const memberships = await tx.membership.findMany({
    where: { tenantId, status: 'ACTIVE' },
    include: {
      roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
    },
  });
  const hasAdministrator = memberships.some((membership) => {
    const keys = new Set(
      membership.roles
        .filter(({ role }) => role.tenantId === tenantId)
        .flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key)),
    );
    return administratorPermissions.every((key) => keys.has(key));
  });
  if (!hasAdministrator) {
    throw new BadRequestException(
      'Keep at least one active administrator with member, role and all-location access.',
    );
  }
}
