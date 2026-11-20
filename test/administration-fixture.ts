import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ORDRA_PERMISSIONS } from '../src/access/permissions';

export async function administrationFixture(prisma: PrismaClient, tenantId: string) {
  const permissions = await Promise.all(
    ORDRA_PERMISSIONS.map((permission) =>
      prisma.permission.upsert({ where: { key: permission.key }, create: permission, update: {} }),
    ),
  );
  const role = await prisma.role.create({
    data: {
      tenantId,
      name: `Administrator ${randomUUID()}`,
      permissions: { create: permissions.map(({ id }) => ({ permissionId: id })) },
    },
  });
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      displayName: 'Administrator',
    },
  });
  const member = await prisma.membership.create({
    data: {
      tenantId,
      userId: user.id,
      status: 'ACTIVE',
      roles: { create: { roleId: role.id } },
    },
  });
  return { context: { tenantId, userId: user.id, membershipId: member.id }, role, member };
}
