import { UnauthorizedException } from '@nestjs/common';
import { MembershipStatus, TenantStatus, TenantSubscriptionStatus } from '@prisma/client';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  it('returns a stable frontend current-user context', async () => {
    const expiresAt = new Date('2026-10-14T10:00:00.000Z');
    const createdAt = new Date('2026-10-07T10:00:00.000Z');
    const currentPeriodStart = new Date('2026-10-01T00:00:00.000Z');
    const currentPeriodEnd = new Date('2026-10-31T23:59:59.000Z');
    const prisma = {
      session: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'session_1',
          tenantId: 'tenant_1',
          userId: 'user_1',
          membershipId: 'membership_1',
          expiresAt,
          createdAt,
          user: {
            id: 'user_1',
            email: 'owner@ordra.test',
            displayName: 'Owner User',
          },
          tenant: {
            id: 'tenant_1',
            name: 'Acme Stores',
            slug: 'acme',
            status: TenantStatus.ACTIVE,
            countryCode: 'NG',
            baseCurrency: 'NGN',
            marketProfile: { code: 'NG', name: 'Nigeria' },
            subscriptions: [
              {
                id: 'subscription_1',
                status: TenantSubscriptionStatus.ACTIVE,
                currentPeriodStart,
                currentPeriodEnd,
                graceUntil: null,
                platformPlan: {
                  id: 'plan_1',
                  code: 'starter',
                  name: 'Starter',
                  priceMinor: 1500000,
                  currencyCode: 'NGN',
                  marketPrices: [],
                },
              },
            ],
          },
          membership: {
            id: 'membership_1',
            status: MembershipStatus.ACTIVE,
            roles: [
              {
                role: {
                  id: 'role_2',
                  name: 'Inventory Lead',
                  description: null,
                  isSystem: false,
                  permissions: [
                    { permission: { key: 'inventory.manage', description: 'Manage inventory.' } },
                    { permission: { key: 'inventory.read', description: 'Read inventory.' } },
                  ],
                },
              },
              {
                role: {
                  id: 'role_1',
                  name: 'Tenant Admin',
                  description: 'Full tenant administrator.',
                  isSystem: true,
                  permissions: [
                    { permission: { key: 'inventory.read', description: 'Read inventory.' } },
                    {
                      permission: { key: 'operations.billing.read', description: 'Read billing.' },
                    },
                  ],
                },
              },
            ],
            branchScopes: [
              {
                branch: {
                  id: 'branch_2',
                  name: 'Lekki Branch',
                  code: 'LEK',
                  isActive: true,
                },
              },
              {
                branch: {
                  id: 'branch_1',
                  name: 'Main Branch',
                  code: 'MAIN',
                  isActive: true,
                },
              },
            ],
            warehouseScopes: [
              {
                warehouse: {
                  id: 'warehouse_1',
                  branchId: 'branch_1',
                  name: 'Main Warehouse',
                  code: 'MAIN',
                  isActive: true,
                },
              },
            ],
          },
        }),
      },
    };
    const service = new AuthService(prisma as never, {} as never, {} as never, {} as never);

    await expect(service.getCurrentUserContext('session_1')).resolves.toEqual({
      session: {
        id: 'session_1',
        expiresAt,
        createdAt,
      },
      user: {
        id: 'user_1',
        email: 'owner@ordra.test',
        displayName: 'Owner User',
      },
      tenant: {
        id: 'tenant_1',
        name: 'Acme Stores',
        slug: 'acme',
        status: TenantStatus.ACTIVE,
        countryCode: 'NG',
        baseCurrency: 'NGN',
        marketSettings: null,
      },
      activeBranch: null,
      membership: {
        id: 'membership_1',
        status: MembershipStatus.ACTIVE,
        roles: [
          {
            id: 'role_2',
            name: 'Inventory Lead',
            description: null,
            isSystem: false,
          },
          {
            id: 'role_1',
            name: 'Tenant Admin',
            description: 'Full tenant administrator.',
            isSystem: true,
          },
        ],
        branchScopes: [
          {
            id: 'branch_2',
            name: 'Lekki Branch',
            code: 'LEK',
            isActive: true,
          },
          {
            id: 'branch_1',
            name: 'Main Branch',
            code: 'MAIN',
            isActive: true,
          },
        ],
        warehouseScopes: [
          {
            id: 'warehouse_1',
            branchId: 'branch_1',
            name: 'Main Warehouse',
            code: 'MAIN',
            isActive: true,
          },
        ],
      },
      permissions: ['inventory.manage', 'inventory.read', 'operations.billing.read'],
      subscription: {
        id: 'subscription_1',
        status: TenantSubscriptionStatus.ACTIVE,
        currentPeriodStart,
        currentPeriodEnd,
        graceUntil: null,
        plan: {
          id: 'plan_1',
          code: 'starter',
          name: 'Starter',
          priceMinor: 1500000,
          currencyCode: 'NGN',
          marketPrices: [],
        },
        effectivePrice: {
          priceMinor: 1500000,
          currencyCode: 'NGN',
          market: { code: 'NG', name: 'Nigeria' },
          source: 'PLAN_DEFAULT',
        },
      },
      platform: {
        isPlatformOperator: false,
        role: null,
      },
    });

    expect(prisma.session.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'session_1',
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) as Date },
        tenant: { status: 'ACTIVE' },
        membership: { status: 'ACTIVE' },
      },
      select: expect.any(Object) as object,
    });
  });

  it('rejects missing or expired current-user sessions', async () => {
    const service = new AuthService(
      {
        session: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.getCurrentUserContext('session_1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
