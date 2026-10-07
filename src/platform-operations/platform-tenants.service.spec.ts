import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PlatformOperatorRole, TenantStatus } from '@prisma/client';
import { PlatformAuthenticatedContext } from '../platform-auth/platform-auth.types';
import { PlatformTenantsService } from './platform-tenants.service';

describe('PlatformTenantsService', () => {
  it('suspends an active tenant with platform audit history', async () => {
    const tenant = tenantFixture({ status: TenantStatus.ACTIVE });
    const suspendedTenant = tenantFixture({ status: TenantStatus.SUSPENDED });
    const tx = {
      tenant: {
        findUnique: jest.fn().mockResolvedValue(tenant),
        update: jest.fn().mockResolvedValue(suspendedTenant),
      },
      platformAuditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformTenantsService(prisma as never);

    await expect(
      service.suspendTenant(platformContext(), 'tenant_1', {
        reason: '  Overdue subscription and failed outreach  ',
      }),
    ).resolves.toBe(suspendedTenant);

    expect(tx.tenant.findUnique).toHaveBeenCalledWith({ where: { id: 'tenant_1' } });
    expect(tx.tenant.update).toHaveBeenCalledWith({
      where: { id: 'tenant_1' },
      data: { status: TenantStatus.SUSPENDED },
    });
    expect(tx.platformAuditEvent.create).toHaveBeenCalledWith({
      data: {
        operatorId: 'operator_1',
        action: 'TENANT_SUSPENDED',
        entityType: 'Tenant',
        entityId: 'tenant_1',
        metadata: {
          tenantName: 'Acme Stores',
          tenantSlug: 'acme',
          previousStatus: TenantStatus.ACTIVE,
          nextStatus: TenantStatus.SUSPENDED,
          reason: 'Overdue subscription and failed outreach',
          operatorRole: PlatformOperatorRole.ADMIN,
        },
      },
    });
  });

  it('reactivates a suspended tenant with platform audit history', async () => {
    const tenant = tenantFixture({ status: TenantStatus.SUSPENDED });
    const activeTenant = tenantFixture({ status: TenantStatus.ACTIVE });
    const tx = {
      tenant: {
        findUnique: jest.fn().mockResolvedValue(tenant),
        update: jest.fn().mockResolvedValue(activeTenant),
      },
      platformAuditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformTenantsService(prisma as never);

    await expect(
      service.reactivateTenant(platformContext(), 'tenant_1', {
        reason: 'Subscription settled',
      }),
    ).resolves.toBe(activeTenant);

    expect(tx.tenant.update).toHaveBeenCalledWith({
      where: { id: 'tenant_1' },
      data: { status: TenantStatus.ACTIVE },
    });
    const auditCreate = tx.platformAuditEvent.create as jest.MockedFunction<
      (args: PlatformAuditCreateArgs) => Promise<unknown>
    >;
    const auditArgs = auditCreate.mock.calls[0]?.[0];
    expect(auditArgs).toBeDefined();
    if (!auditArgs) {
      throw new Error('Expected tenant reactivation audit event.');
    }
    expect(auditArgs.data).toMatchObject({
      operatorId: 'operator_1',
      action: 'TENANT_REACTIVATED',
      entityType: 'Tenant',
      entityId: 'tenant_1',
    });
  });

  it('does not reveal missing tenants as lifecycle state errors', async () => {
    const tx = {
      tenant: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      platformAuditEvent: {
        create: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformTenantsService(prisma as never);

    await expect(
      service.suspendTenant(platformContext(), 'tenant_missing', { reason: 'Risk review' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects archived tenant lifecycle changes', async () => {
    const tx = {
      tenant: {
        findUnique: jest.fn().mockResolvedValue(tenantFixture({ status: TenantStatus.ARCHIVED })),
        update: jest.fn(),
      },
      platformAuditEvent: {
        create: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformTenantsService(prisma as never);

    await expect(
      service.suspendTenant(platformContext(), 'tenant_1', { reason: 'Risk review' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.tenant.update).not.toHaveBeenCalled();
    expect(tx.platformAuditEvent.create).not.toHaveBeenCalled();
  });
});

function platformContext(
  overrides: Partial<PlatformAuthenticatedContext> = {},
): PlatformAuthenticatedContext {
  return {
    platformSessionId: 'platform_session_1',
    platformOperatorId: 'operator_1',
    email: 'ops@ordra.test',
    displayName: 'Ops Admin',
    role: PlatformOperatorRole.ADMIN,
    ...overrides,
  };
}

function tenantFixture(overrides: Partial<TenantFixture> = {}): TenantFixture {
  return {
    id: 'tenant_1',
    name: 'Acme Stores',
    slug: 'acme',
    countryCode: 'NG',
    baseCurrency: 'NGN',
    status: TenantStatus.ACTIVE,
    createdAt: new Date('2026-10-07T08:00:00.000Z'),
    updatedAt: new Date('2026-10-07T08:00:00.000Z'),
    ...overrides,
  };
}

type TenantFixture = {
  id: string;
  name: string;
  slug: string;
  countryCode: string;
  baseCurrency: string;
  status: TenantStatus;
  createdAt: Date;
  updatedAt: Date;
};

type PlatformAuditCreateArgs = {
  data: {
    operatorId: string;
    action: string;
    entityType: string;
    entityId: string;
  };
};
