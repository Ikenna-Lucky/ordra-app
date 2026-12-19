import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantSubscriptionStatus } from '@prisma/client';
import { ALLOW_SUBSCRIPTION_PAYMENT_ACTION_KEY } from '../common/decorators/allow-subscription-payment-action.decorator';
import { REQUIRED_PERMISSION_KEY } from '../common/decorators/require-permission.decorator';
import { AccessGuard } from './access.guard';

describe('AccessGuard', () => {
  it('denies operations without an explicit permission policy', async () => {
    const guard = new AccessGuard(reflector(''), {} as never, {} as never);
    await expect(guard.canActivate(executionContext({}, 'GET'))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('checks subscription access before tenant permissions', async () => {
    const session = sessionFixture(TenantSubscriptionStatus.READ_ONLY);
    const guard = new AccessGuard(
      reflector('master_data.manage'),
      {
        findActiveSessionFromAuthorizationHeader: jest.fn().mockResolvedValue(session),
      } as never,
      {
        assertHttpMethodAllowed: jest.fn(() => {
          throw new ForbiddenException('Tenant subscription is read-only.');
        }),
      } as never,
    );

    await expect(
      guard.canActivate(executionContext({ authorization: 'Bearer token' }, 'POST')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows read requests when subscription and permission checks pass', async () => {
    const request = { headers: { authorization: 'Bearer token' }, method: 'GET' };
    const session = sessionFixture(TenantSubscriptionStatus.ACTIVE);
    const subscriptionAccess = { assertHttpMethodAllowed: jest.fn() };
    const guard = new AccessGuard(
      reflector('master_data.read'),
      {
        findActiveSessionFromAuthorizationHeader: jest.fn().mockResolvedValue(session),
      } as never,
      subscriptionAccess as never,
    );

    await expect(
      guard.canActivate(executionContext(request.headers, request.method, request)),
    ).resolves.toBe(true);

    expect(subscriptionAccess.assertHttpMethodAllowed).toHaveBeenCalledWith(session, 'GET', {
      allowSubscriptionPaymentAction: undefined,
    });
    expect(request).toMatchObject({
      auth: {
        sessionId: 'session_1',
        tenantId: 'tenant_1',
        userId: 'user_1',
        membershipId: 'membership_1',
      },
    });
  });
});

function reflector(
  requiredPermission: string,
  allowSubscriptionPaymentAction?: boolean,
): Reflector {
  return {
    getAllAndOverride: jest.fn((key) => {
      if (key === REQUIRED_PERMISSION_KEY) {
        return requiredPermission;
      }

      if (key === ALLOW_SUBSCRIPTION_PAYMENT_ACTION_KEY) {
        return allowSubscriptionPaymentAction;
      }

      return undefined;
    }),
  } as never;
}

function executionContext(
  headers: Record<string, string>,
  method: string,
  request: Record<string, unknown> = { headers, method },
) {
  request.headers = headers;
  request.method = method;

  return {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as never;
}

function sessionFixture(status: TenantSubscriptionStatus) {
  return {
    id: 'session_1',
    tenantId: 'tenant_1',
    userId: 'user_1',
    membershipId: 'membership_1',
    tenant: {
      subscriptions: [{ status, graceUntil: null }],
    },
    membership: {
      roles: [
        {
          role: {
            tenantId: 'tenant_1',
            permissions: [{ permission: { key: 'master_data.read' } }],
          },
        },
      ],
    },
  };
}
