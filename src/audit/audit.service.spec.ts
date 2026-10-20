import { REQUIRED_PERMISSION_KEY } from '../common/decorators/require-permission.decorator';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

describe('Audit event listing', () => {
  it('requires audit read permission', () => {
    const method = Object.getOwnPropertyDescriptor(AuditController.prototype, 'listEvents')?.value as object;
    expect(Reflect.getMetadata(REQUIRED_PERMISSION_KEY, method) as unknown)
      .toBe('audit.events.read');
  });

  it('limits results to the tenant, applies server pagination, and excludes metadata', async () => {
    const createdAt = new Date('2026-10-19T09:00:00.000Z');
    const findMany = jest.fn().mockResolvedValue([{
      id: 'event_1',
      userId: 'user_1',
      action: 'ROLE_CREATED',
      entityType: 'Role',
      entityId: 'role_1',
      createdAt,
      user: { displayName: 'Admin', email: 'admin@example.com' },
      metadata: { secret: 'must never reach the list' },
    }]);
    const count = jest.fn().mockResolvedValue(26);
    const prisma = {
      auditEvent: { findMany, count },
      $transaction: jest.fn((reads: Array<Promise<unknown>>) => Promise.all(reads)),
    };
    const service = new AuditService(prisma as never);

    const result = await service.listEvents(
      { tenantId: 'tenant_1', userId: 'user_1', membershipId: 'member_1' },
      { action: 'ROLE_CREATED', entityType: 'Role', entityId: 'role_1', page: 2, pageSize: 25 },
    );

    const readQuery = (findMany.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0];
    expect(readQuery).toMatchObject({
      where: { tenantId: 'tenant_1', action: 'ROLE_CREATED', entityType: 'Role', entityId: 'role_1' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 25,
      take: 25,
    });
    expect(readQuery.select).not.toHaveProperty('metadata');
    expect(count).toHaveBeenCalledWith({
      where: { tenantId: 'tenant_1', action: 'ROLE_CREATED', entityType: 'Role', entityId: 'role_1' },
    });
    expect(result).toEqual({
      items: [{
        id: 'event_1',
        userId: 'user_1',
        action: 'ROLE_CREATED',
        entityType: 'Role',
        entityId: 'role_1',
        createdAt,
        actor: { displayName: 'Admin', email: 'admin@example.com' },
      }],
      page: 2,
      pageSize: 25,
      total: 26,
      totalPages: 2,
    });
  });
});
