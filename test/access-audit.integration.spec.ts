import { PrismaClient } from '@prisma/client';
import { AccessService } from '../src/access/access.service';
import { administrationFixture } from './administration-fixture';

const testDatabaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = testDatabaseUrl ? describe : describe.skip;

run('Role changes and audit history (PostgreSQL)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    const databaseName = new URL(testDatabaseUrl!).pathname.split('/').pop();
    if (!databaseName || !/(?:^|_)(?:test|qa)$/.test(databaseName)) {
      throw new Error('Use a disposable database whose name ends in _test or _qa.');
    }
    prisma = new PrismaClient({ datasources: { db: { url: testDatabaseUrl! } } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('keeps role mutations tenant-scoped and rolls them back when audit persistence fails', async () => {
    const tenant = await prisma.tenant.create({
      data: { name: 'Role QA', slug: `role-qa-${Date.now()}` },
    });
    const other = await prisma.tenant.create({
      data: { name: 'Other role QA', slug: `other-role-qa-${Date.now()}` },
    });
    const service = new AccessService(prisma as never);
    const { context } = await administrationFixture(prisma, tenant.id);
    const role = await service.createRole(context, {
      name: 'Audited role',
      permissionKeys: ['audit.events.read'],
    });
    const otherRole = await prisma.role.create({
      data: { tenantId: other.id, name: 'Other role' },
    });
    await expect(service.grantPermission(context, otherRole.id, 'exports.manage')).rejects.toThrow(
      'Role not found for this tenant.',
    );
    expect(
      await prisma.auditEvent.count({
        where: { tenantId: tenant.id, action: 'ROLE_CREATED', entityId: role.id },
      }),
    ).toBe(1);

    await prisma.$executeRawUnsafe(`
      CREATE FUNCTION qa_reject_role_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."action" IN ('ROLE_CREATED', 'ROLE_PERMISSION_GRANTED', 'ROLE_PERMISSION_REVOKED') THEN
          RAISE EXCEPTION 'qa forced audit failure';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER qa_reject_role_audit_before_insert
      BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION qa_reject_role_audit();
    `);
    try {
      await expect(service.createRole(context, { name: 'Should roll back' })).rejects.toThrow(
        'qa forced audit failure',
      );
      expect(
        await prisma.role.count({
          where: { tenantId: tenant.id, name: 'Should roll back' },
        }),
      ).toBe(0);

      await expect(service.grantPermission(context, role.id, 'exports.manage')).rejects.toThrow(
        'qa forced audit failure',
      );
      expect(
        await prisma.rolePermission.count({
          where: { roleId: role.id, permission: { key: 'exports.manage' } },
        }),
      ).toBe(0);

      await expect(service.revokePermission(context, role.id, 'audit.events.read')).rejects.toThrow(
        'qa forced audit failure',
      );
      expect(
        await prisma.rolePermission.count({
          where: { roleId: role.id, permission: { key: 'audit.events.read' } },
        }),
      ).toBe(1);
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP TRIGGER qa_reject_role_audit_before_insert ON "AuditEvent"',
      );
      await prisma.$executeRawUnsafe('DROP FUNCTION qa_reject_role_audit()');
    }
  });
});
