import { ForbiddenException } from '@nestjs/common';
import { TenantSubscriptionStatus } from '@prisma/client';
import { SubscriptionAccessService } from './subscription-access.service';

describe('SubscriptionAccessService', () => {
  const service = new SubscriptionAccessService();

  it('allows writes for active and trial subscriptions', () => {
    expect(() =>
      service.assertHttpMethodAllowed(session(TenantSubscriptionStatus.ACTIVE), 'POST'),
    ).not.toThrow();
    expect(() =>
      service.assertHttpMethodAllowed(session(TenantSubscriptionStatus.TRIAL), 'PATCH'),
    ).not.toThrow();
  });

  it('allows writes for past-due subscriptions still inside grace', () => {
    expect(() =>
      service.assertHttpMethodAllowed(
        session(TenantSubscriptionStatus.PAST_DUE, futureDate()),
        'POST',
      ),
    ).not.toThrow();
  });

  it('blocks writes but allows reads for read-only subscriptions', () => {
    expect(() =>
      service.assertHttpMethodAllowed(session(TenantSubscriptionStatus.READ_ONLY), 'GET'),
    ).not.toThrow();

    expect(() =>
      service.assertHttpMethodAllowed(session(TenantSubscriptionStatus.READ_ONLY), 'POST'),
    ).toThrow(ForbiddenException);
  });

  it('allows payment actions for read-only subscriptions', () => {
    expect(() =>
      service.assertHttpMethodAllowed(session(TenantSubscriptionStatus.READ_ONLY), 'POST', {
        allowSubscriptionPaymentAction: true,
      }),
    ).not.toThrow();
  });

  it('blocks writes for past-due subscriptions outside grace', () => {
    expect(() =>
      service.assertHttpMethodAllowed(
        session(TenantSubscriptionStatus.PAST_DUE, pastDate()),
        'PUT',
      ),
    ).toThrow(ForbiddenException);
  });

  it('blocks all access for cancelled subscriptions', () => {
    expect(() =>
      service.assertHttpMethodAllowed(session(TenantSubscriptionStatus.CANCELLED), 'GET'),
    ).toThrow(ForbiddenException);
  });

  it('blocks access when a tenant has no subscription', () => {
    expect(() => service.assertHttpMethodAllowed({ tenant: { subscriptions: [] } }, 'GET')).toThrow(
      ForbiddenException,
    );
  });
});

function session(status: TenantSubscriptionStatus, graceUntil: Date | null = null) {
  return {
    tenant: {
      subscriptions: [
        {
          status,
          graceUntil,
        },
      ],
    },
  };
}

function futureDate() {
  return new Date(Date.now() + 60_000);
}

function pastDate() {
  return new Date(Date.now() - 60_000);
}
