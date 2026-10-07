import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PlatformOperatorRole,
  PlatformPlanStatus,
  Prisma,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { PlatformAuthenticatedContext } from '../platform-auth/platform-auth.types';
import { ChangeSubscriptionPlanDto } from './dto/change-subscription-plan.dto';
import { ChangeSubscriptionStatusDto } from './dto/change-subscription-status.dto';

@Injectable()
export class PlatformSubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  listSubscriptions() {
    return this.prisma.tenantSubscription.findMany({
      include: this.subscriptionInclude(),
      orderBy: [{ currentPeriodEnd: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    });
  }

  async getTenantSubscription(tenantId: string) {
    const subscription = await this.findCurrentSubscription(tenantId);

    if (!subscription) {
      throw new NotFoundException('Tenant subscription not found.');
    }

    return subscription;
  }

  async changeTenantPlan(
    context: PlatformAuthenticatedContext,
    tenantId: string,
    dto: ChangeSubscriptionPlanDto,
  ) {
    const reason = this.requiredReason(dto.reason);
    const planCode = dto.planCode.trim();

    return this.prisma.$transaction(async (tx) => {
      const [subscription, nextPlan] = await Promise.all([
        tx.tenantSubscription.findFirst({
          where: { tenantId },
          include: this.subscriptionInclude(),
          orderBy: { currentPeriodEnd: 'desc' },
        }),
        tx.platformPlan.findUnique({
          where: { code: planCode },
        }),
      ]);

      if (!subscription) {
        throw new NotFoundException('Tenant subscription not found.');
      }

      if (!nextPlan || nextPlan.status !== PlatformPlanStatus.ACTIVE) {
        throw new BadRequestException('Target platform plan is not active.');
      }

      if (subscription.platformPlanId === nextPlan.id) {
        throw new BadRequestException('Tenant is already on this platform plan.');
      }

      const updatedSubscription = await tx.tenantSubscription.update({
        where: { id: subscription.id },
        data: { platformPlanId: nextPlan.id },
        include: this.subscriptionInclude(),
      });

      await tx.platformAuditEvent.create({
        data: {
          operatorId: context.platformOperatorId,
          action: 'TENANT_SUBSCRIPTION_PLAN_CHANGED',
          entityType: 'TenantSubscription',
          entityId: subscription.id,
          metadata: {
            tenantId,
            previousPlanCode: subscription.platformPlan.code,
            nextPlanCode: nextPlan.code,
            reason,
            operatorRole: context.role,
          },
        },
      });

      return updatedSubscription;
    });
  }

  async changeSubscriptionStatus(
    context: PlatformAuthenticatedContext,
    tenantId: string,
    dto: ChangeSubscriptionStatusDto,
  ) {
    const reason = this.requiredReason(dto.reason);
    const graceUntil = this.parseGraceUntil(dto.status, dto.graceUntil);

    return this.prisma.$transaction(async (tx) => {
      const subscription = await tx.tenantSubscription.findFirst({
        where: { tenantId },
        include: this.subscriptionInclude(),
        orderBy: { currentPeriodEnd: 'desc' },
      });

      if (!subscription) {
        throw new NotFoundException('Tenant subscription not found.');
      }

      this.assertStatusTransition(subscription.status, dto.status);

      const updatedSubscription = await tx.tenantSubscription.update({
        where: { id: subscription.id },
        data: {
          status: dto.status,
          graceUntil,
        },
        include: this.subscriptionInclude(),
      });

      await tx.platformAuditEvent.create({
        data: {
          operatorId: context.platformOperatorId,
          action: 'TENANT_SUBSCRIPTION_STATUS_CHANGED',
          entityType: 'TenantSubscription',
          entityId: subscription.id,
          metadata: {
            tenantId,
            previousStatus: subscription.status,
            nextStatus: dto.status,
            graceUntil: graceUntil?.toISOString(),
            reason,
            operatorRole: context.role,
          },
        },
      });

      return updatedSubscription;
    });
  }

  private findCurrentSubscription(tenantId: string) {
    return this.prisma.tenantSubscription.findFirst({
      where: { tenantId },
      include: this.subscriptionInclude(),
      orderBy: { currentPeriodEnd: 'desc' },
    });
  }

  private subscriptionInclude(): Prisma.TenantSubscriptionInclude {
    return {
      tenant: { select: { id: true, name: true, slug: true, status: true } },
      platformPlan: true,
    };
  }

  private requiredReason(rawReason: string) {
    const reason = rawReason.trim();

    if (!reason) {
      throw new BadRequestException('A reason is required for subscription changes.');
    }

    return reason;
  }

  private parseGraceUntil(status: TenantSubscriptionStatus, rawGraceUntil?: string) {
    if (!rawGraceUntil) {
      return status === TenantSubscriptionStatus.PAST_DUE ? undefined : null;
    }

    const graceUntil = new Date(rawGraceUntil);

    if (Number.isNaN(graceUntil.getTime())) {
      throw new BadRequestException('Grace period date is invalid.');
    }

    if (
      status !== TenantSubscriptionStatus.PAST_DUE &&
      status !== TenantSubscriptionStatus.READ_ONLY
    ) {
      throw new BadRequestException(
        'Grace period is only allowed for past-due or read-only subscriptions.',
      );
    }

    return graceUntil;
  }

  private assertStatusTransition(
    currentStatus: TenantSubscriptionStatus,
    nextStatus: TenantSubscriptionStatus,
  ) {
    if (currentStatus === nextStatus) {
      throw new BadRequestException(`Subscription is already ${nextStatus.toLowerCase()}.`);
    }

    if (
      currentStatus === TenantSubscriptionStatus.CANCELLED &&
      nextStatus !== TenantSubscriptionStatus.ACTIVE
    ) {
      throw new BadRequestException('Cancelled subscriptions can only be reactivated to active.');
    }
  }
}

export const SUBSCRIPTION_MANAGEMENT_ROLES = [
  PlatformOperatorRole.OWNER,
  PlatformOperatorRole.ADMIN,
  PlatformOperatorRole.BILLING,
] as const;
