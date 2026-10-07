import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { TenantSubscriptionStatus } from '@prisma/client';
import { AuthGuard } from './auth.guard';

describe('AuthGuard', () => {
  it('attaches tenant auth context when session and subscription are usable', async () => {
    const request = { headers: { authorization: 'Bearer token' } };
    const session = sessionFixture(TenantSubscriptionStatus.ACTIVE);
    const subscriptionAccess = { assertSessionIsUsable: jest.fn() };
    const guard = new AuthGuard(
      {
        findActiveSessionFromAuthorizationHeader: jest.fn().mockResolvedValue(session),
      } as never,
      subscriptionAccess as never,
    );

    await expect(guard.canActivate(executionContext(request))).resolves.toBe(true);

    expect(subscriptionAccess.assertSessionIsUsable).toHaveBeenCalledWith(session);
    expect(request).toMatchObject({
      auth: {
        sessionId: 'session_1',
        tenantId: 'tenant_1',
        userId: 'user_1',
        membershipId: 'membership_1',
      },
    });
  });

  it('rejects missing sessions', async () => {
    const guard = new AuthGuard(
      {
        findActiveSessionFromAuthorizationHeader: jest.fn().mockResolvedValue(null),
      } as never,
      { assertSessionIsUsable: jest.fn() } as never,
    );

    await expect(guard.canActivate(executionContext({ headers: {} }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects unusable tenant subscriptions', async () => {
    const guard = new AuthGuard(
      {
        findActiveSessionFromAuthorizationHeader: jest
          .fn()
          .mockResolvedValue(sessionFixture(TenantSubscriptionStatus.CANCELLED)),
      } as never,
      {
        assertSessionIsUsable: jest.fn(() => {
          throw new ForbiddenException('Tenant subscription is cancelled.');
        }),
      } as never,
    );

    await expect(
      guard.canActivate(executionContext({ headers: { authorization: 'Bearer token' } })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

function executionContext(request: Record<string, unknown>) {
  return {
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
  };
}
