import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  PlatformOperatorRole,
  PlatformInvoiceStatus,
  PlatformPlanStatus,
  TenantStatus,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { PlatformAuthenticatedContext } from '../platform-auth/platform-auth.types';
import { PlatformSubscriptionsService } from './platform-subscriptions.service';

describe('PlatformSubscriptionsService', () => {
  it('lists subscriptions with tenant and plan context', async () => {
    const prisma = {
      tenantSubscription: {
        findMany: jest.fn().mockResolvedValue([subscriptionFixture()]),
      },
    };
    const service = new PlatformSubscriptionsService(prisma as never);

    await expect(service.listSubscriptions()).resolves.toHaveLength(1);

    expect(prisma.tenantSubscription.findMany).toHaveBeenCalledWith({
      include: subscriptionInclude,
      orderBy: [{ currentPeriodEnd: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    });
  });

  it('changes a tenant subscription plan and audits the reason', async () => {
    const currentSubscription = subscriptionFixture();
    const nextPlan = {
      id: 'plan_growth',
      code: 'GROWTH',
      name: 'Growth',
      status: PlatformPlanStatus.ACTIVE,
      priceMinor: 3500000,
      currencyCode: 'USD',
      marketPrices: [],
    };
    const updatedSubscription = subscriptionFixture({
      platformPlanId: 'plan_growth',
      platformPlan: nextPlan,
    });
    const tx = {
      tenantSubscription: {
        findFirst: jest.fn().mockResolvedValue(currentSubscription),
        update: jest.fn().mockResolvedValue(updatedSubscription),
      },
      platformPlan: {
        findUnique: jest.fn().mockResolvedValue(nextPlan),
      },
      platformAuditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformSubscriptionsService(prisma as never);

    await expect(
      service.changeTenantPlan(platformContext(), 'tenant_1', {
        planCode: ' GROWTH ',
        reason: ' Customer upgraded after usage review ',
      }),
    ).resolves.toEqual(withEffectivePrice(updatedSubscription));

    expect(tx.platformPlan.findUnique).toHaveBeenCalledWith({ where: { code: 'GROWTH' } });
    expect(tx.tenantSubscription.update).toHaveBeenCalledWith({
      where: { id: 'subscription_1' },
      data: { platformPlanId: 'plan_growth' },
      include: subscriptionInclude,
    });
    expect(tx.platformAuditEvent.create).toHaveBeenCalledWith({
      data: {
        operatorId: 'operator_1',
        action: 'TENANT_SUBSCRIPTION_PLAN_CHANGED',
        entityType: 'TenantSubscription',
        entityId: 'subscription_1',
        metadata: {
          tenantId: 'tenant_1',
          previousPlanCode: 'STARTER',
          nextPlanCode: 'GROWTH',
          reason: 'Customer upgraded after usage review',
          operatorRole: PlatformOperatorRole.BILLING,
        },
      },
    });
  });

  it('changes subscription status and stores grace period metadata', async () => {
    const currentSubscription = subscriptionFixture({ status: TenantSubscriptionStatus.ACTIVE });
    const updatedSubscription = subscriptionFixture({ status: TenantSubscriptionStatus.PAST_DUE });
    const tx = {
      tenantSubscription: {
        findFirst: jest.fn().mockResolvedValue(currentSubscription),
        update: jest.fn().mockResolvedValue(updatedSubscription),
      },
      platformAuditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformSubscriptionsService(prisma as never);

    await expect(
      service.changeSubscriptionStatus(platformContext(), 'tenant_1', {
        status: TenantSubscriptionStatus.PAST_DUE,
        graceUntil: '2099-01-01T00:00:00.000Z',
        reason: 'Invoice overdue',
      }),
    ).resolves.toEqual(withEffectivePrice(updatedSubscription));

    expect(tx.tenantSubscription.update).toHaveBeenCalledWith({
      where: { id: 'subscription_1' },
      data: {
        status: TenantSubscriptionStatus.PAST_DUE,
        graceUntil: new Date('2099-01-01T00:00:00.000Z'),
      },
      include: subscriptionInclude,
    });
    expect(tx.platformAuditEvent.create).toHaveBeenCalledWith({
      data: {
        operatorId: 'operator_1',
        action: 'TENANT_SUBSCRIPTION_STATUS_CHANGED',
        entityType: 'TenantSubscription',
        entityId: 'subscription_1',
        metadata: {
          tenantId: 'tenant_1',
          previousStatus: TenantSubscriptionStatus.ACTIVE,
          nextStatus: TenantSubscriptionStatus.PAST_DUE,
          graceUntil: '2099-01-01T00:00:00.000Z',
          reason: 'Invoice overdue',
          operatorRole: PlatformOperatorRole.BILLING,
        },
      },
    });
  });

  it('rejects inactive target plans', async () => {
    const tx = {
      tenantSubscription: {
        findFirst: jest.fn().mockResolvedValue(subscriptionFixture()),
      },
      platformPlan: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'plan_retired',
          code: 'OLD',
          status: PlatformPlanStatus.RETIRED,
        }),
      },
      platformAuditEvent: {
        create: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformSubscriptionsService(prisma as never);

    await expect(
      service.changeTenantPlan(platformContext(), 'tenant_1', {
        planCode: 'OLD',
        reason: 'Plan correction',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.platformAuditEvent.create).not.toHaveBeenCalled();
  });

  it('returns not found for tenants without a subscription', async () => {
    const tx = {
      tenantSubscription: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      platformPlan: {
        findUnique: jest.fn(),
      },
      platformAuditEvent: {
        create: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformSubscriptionsService(prisma as never);

    await expect(
      service.changeTenantPlan(platformContext(), 'tenant_missing', {
        planCode: 'GROWTH',
        reason: 'Upgrade request',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects duplicate status changes', async () => {
    const tx = {
      tenantSubscription: {
        findFirst: jest.fn().mockResolvedValue(
          subscriptionFixture({
            status: TenantSubscriptionStatus.ACTIVE,
          }),
        ),
        update: jest.fn(),
      },
      platformAuditEvent: {
        create: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformSubscriptionsService(prisma as never);

    await expect(
      service.changeSubscriptionStatus(platformContext(), 'tenant_1', {
        status: TenantSubscriptionStatus.ACTIVE,
        reason: 'No change',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.tenantSubscription.update).not.toHaveBeenCalled();
  });

  it('issues the current subscription invoice from the tenant market price', async () => {
    const subscription = subscriptionFixture({
      tenant: {
        id: 'tenant_1',
        name: 'Acme Stores',
        slug: 'acme',
        status: TenantStatus.ACTIVE,
        baseCurrency: 'USD',
        marketProfile: { code: 'US', name: 'United States' },
        marketSettings: null,
      },
      platformPlan: {
        id: 'plan_starter',
        code: 'STARTER',
        name: 'Starter',
        status: PlatformPlanStatus.ACTIVE,
        priceMinor: 1500000,
        currencyCode: 'USD',
        marketPrices: [
          {
            priceMinor: 2900,
            currencyCode: 'USD',
            isActive: true,
            marketProfile: { code: 'US', name: 'United States' },
          },
        ],
      },
    });
    const invoice = {
      id: 'platform_invoice_1',
      tenantId: 'tenant_1',
      reference: 'ORDRA-SUB-20261001-20261101',
      amountMinor: 2900,
      currencyCode: 'USD',
      status: PlatformInvoiceStatus.ISSUED,
      dueDate: subscription.currentPeriodEnd,
    };
    const tx = {
      platformSubscriptionInvoice: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(invoice),
      },
      platformAuditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      tenantSubscription: {
        findFirst: jest.fn().mockResolvedValue(subscription),
      },
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformSubscriptionsService(prisma as never);

    await expect(service.issueCurrentInvoice(platformContext(), 'tenant_1')).resolves.toBe(invoice);

    expect(tx.platformSubscriptionInvoice.findUnique).toHaveBeenCalledWith({
      where: {
        tenantId_reference: {
          tenantId: 'tenant_1',
          reference: 'ORDRA-SUB-20261001-20261101',
        },
      },
    });
    expect(tx.platformSubscriptionInvoice.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        reference: 'ORDRA-SUB-20261001-20261101',
        amountMinor: 2900,
        currencyCode: 'USD',
        status: PlatformInvoiceStatus.ISSUED,
        dueDate: subscription.currentPeriodEnd,
      },
    });
    expect(tx.platformAuditEvent.create).toHaveBeenCalledWith({
      data: {
        operatorId: 'operator_1',
        action: 'TENANT_SUBSCRIPTION_INVOICE_ISSUED',
        entityType: 'PlatformSubscriptionInvoice',
        entityId: 'platform_invoice_1',
        metadata: {
          tenantId: 'tenant_1',
          subscriptionId: 'subscription_1',
          platformPlanCode: 'STARTER',
          reference: 'ORDRA-SUB-20261001-20261101',
          amountMinor: 2900,
          currencyCode: 'USD',
          periodStart: '2026-10-01T00:00:00.000Z',
          periodEnd: '2026-11-01T00:00:00.000Z',
          priceSource: 'MARKET_PRICE',
          marketCode: 'US',
          operatorRole: PlatformOperatorRole.BILLING,
        },
      },
    });
  });

  it('returns an existing current-period invoice without creating a duplicate', async () => {
    const existingInvoice = {
      id: 'platform_invoice_existing',
      reference: 'ORDRA-SUB-20261001-20261101',
      amountMinor: 1500000,
      currencyCode: 'USD',
    };
    const tx = {
      platformSubscriptionInvoice: {
        findUnique: jest.fn().mockResolvedValue(existingInvoice),
        create: jest.fn(),
      },
      platformAuditEvent: {
        create: jest.fn(),
      },
    };
    const prisma = {
      tenantSubscription: {
        findFirst: jest.fn().mockResolvedValue(subscriptionFixture()),
      },
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new PlatformSubscriptionsService(prisma as never);

    await expect(service.issueCurrentInvoice(platformContext(), 'tenant_1')).resolves.toBe(
      existingInvoice,
    );

    expect(tx.platformSubscriptionInvoice.create).not.toHaveBeenCalled();
    expect(tx.platformAuditEvent.create).not.toHaveBeenCalled();
  });
});

const subscriptionInclude = {
  tenant: {
    include: {
      marketProfile: { select: { code: true, name: true } },
      marketSettings: {
        select: {
          baseCurrency: true,
          marketProfile: { select: { code: true, name: true } },
        },
      },
    },
  },
  platformPlan: {
    include: {
      marketPrices: {
        where: { isActive: true },
        include: { marketProfile: { select: { code: true, name: true } } },
      },
    },
  },
};

function platformContext(
  overrides: Partial<PlatformAuthenticatedContext> = {},
): PlatformAuthenticatedContext {
  return {
    platformSessionId: 'platform_session_1',
    platformOperatorId: 'operator_1',
    email: 'billing@ordra.test',
    displayName: 'Billing Admin',
    role: PlatformOperatorRole.BILLING,
    ...overrides,
  };
}

function subscriptionFixture(overrides: Partial<SubscriptionFixture> = {}): SubscriptionFixture {
  return {
    id: 'subscription_1',
    tenantId: 'tenant_1',
    platformPlanId: 'plan_starter',
    status: TenantSubscriptionStatus.ACTIVE,
    currentPeriodStart: new Date('2026-10-01T00:00:00.000Z'),
    currentPeriodEnd: new Date('2026-11-01T00:00:00.000Z'),
    graceUntil: null,
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    updatedAt: new Date('2026-10-01T00:00:00.000Z'),
    tenant: {
      id: 'tenant_1',
      name: 'Acme Stores',
      slug: 'acme',
      status: TenantStatus.ACTIVE,
      baseCurrency: 'USD',
      marketProfile: { code: 'NG', name: 'Nigeria' },
      marketSettings: null,
    },
    platformPlan: {
      id: 'plan_starter',
      code: 'STARTER',
      name: 'Starter',
      status: PlatformPlanStatus.ACTIVE,
      priceMinor: 1500000,
      currencyCode: 'USD',
      marketPrices: [],
    },
    ...overrides,
  };
}

function withEffectivePrice(subscription: SubscriptionFixture) {
  return {
    ...subscription,
    effectivePrice: {
      priceMinor: subscription.platformPlan.priceMinor,
      currencyCode: subscription.platformPlan.currencyCode,
      market: { code: 'NG', name: 'Nigeria' },
      source: 'PLAN_DEFAULT',
    },
  };
}

type SubscriptionFixture = {
  id: string;
  tenantId: string;
  platformPlanId: string;
  status: TenantSubscriptionStatus;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  graceUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: TenantStatus;
    baseCurrency: string;
    marketProfile: { code: string; name: string } | null;
    marketSettings: {
      baseCurrency: string;
      marketProfile?: { code: string; name: string } | null;
    } | null;
  };
  platformPlan: {
    id: string;
    code: string;
    name: string;
    status: PlatformPlanStatus;
    priceMinor: number;
    currencyCode: string;
    marketPrices: Array<{
      priceMinor: number;
      currencyCode: string;
      isActive: boolean;
      marketProfile: { code: string; name: string };
    }>;
  };
};
