import { ForbiddenException, Injectable } from '@nestjs/common';
import { TenantSubscriptionStatus } from '@prisma/client';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type TenantSubscriptionAccessRecord = {
  status: TenantSubscriptionStatus;
  graceUntil: Date | null;
};

export type TenantSubscriptionAccessSession = {
  tenant: {
    subscriptions?: TenantSubscriptionAccessRecord[];
  };
};

@Injectable()
export class SubscriptionAccessService {
  assertSessionIsUsable(session: TenantSubscriptionAccessSession) {
    const subscription = this.currentSubscription(session);

    if (!subscription) {
      throw new ForbiddenException('Tenant subscription is required.');
    }

    if (subscription.status === TenantSubscriptionStatus.CANCELLED) {
      throw new ForbiddenException('Tenant subscription is cancelled.');
    }
  }

  assertHttpMethodAllowed(
    session: TenantSubscriptionAccessSession,
    method: string,
    options: { allowSubscriptionPaymentAction?: boolean } = {},
  ) {
    this.assertSessionIsUsable(session);

    if (
      this.allowsWriteAccess(this.currentSubscription(session)!) ||
      options.allowSubscriptionPaymentAction
    ) {
      return;
    }

    if (!READ_METHODS.has(method.toUpperCase())) {
      throw new ForbiddenException('Tenant subscription is read-only.');
    }
  }

  private currentSubscription(session: TenantSubscriptionAccessSession) {
    return session.tenant.subscriptions?.[0] ?? null;
  }

  private allowsWriteAccess(subscription: TenantSubscriptionAccessRecord) {
    if (
      subscription.status === TenantSubscriptionStatus.TRIAL ||
      subscription.status === TenantSubscriptionStatus.ACTIVE
    ) {
      return true;
    }

    if (subscription.status === TenantSubscriptionStatus.PAST_DUE) {
      return Boolean(subscription.graceUntil && subscription.graceUntil > new Date());
    }

    return false;
  }
}
