import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PlatformOperatorRole,
  PlatformInvoiceStatus,
  PlatformPlanStatus,
  Prisma,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { effectivePlanPrice } from '../common/platform-billing-pricing';
import { PrismaService } from '../database/prisma.service';
import { PlatformAuthenticatedContext } from '../platform-auth/platform-auth.types';
import { ChangeSubscriptionPlanDto } from './dto/change-subscription-plan.dto';
import { ChangeSubscriptionStatusDto } from './dto/change-subscription-status.dto';

@Injectable()
export class PlatformSubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  listSubscriptions() {
    return this.prisma.tenantSubscription
      .findMany({
        include: this.subscriptionInclude(),
        orderBy: [{ currentPeriodEnd: 'asc' }, { createdAt: 'desc' }],
        take: 100,
      })
      .then((subscriptions) =>
        subscriptions.map((subscription) => this.withEffectivePrice(subscription)),
      );
  }

  async getTenantSubscription(tenantId: string) {
    const subscription = await this.findCurrentSubscription(tenantId);

    if (!subscription) {
      throw new NotFoundException('Tenant subscription not found.');
    }

    return this.withEffectivePrice(subscription);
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

      return this.withEffectivePrice(updatedSubscription);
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

      return this.withEffectivePrice(updatedSubscription);
    });
  }

  async issueCurrentInvoice(context: PlatformAuthenticatedContext, tenantId: string) {
    const subscription = await this.findCurrentSubscription(tenantId);

    if (!subscription) {
      throw new NotFoundException('Tenant subscription not found.');
    }

    if (
      subscription.status === TenantSubscriptionStatus.CANCELLED ||
      subscription.status === TenantSubscriptionStatus.READ_ONLY
    ) {
      throw new BadRequestException('Subscription status does not allow invoice generation.');
    }

    const effectivePrice = this.effectivePrice(subscription);
    const reference = this.invoiceReference(subscription);

    return this.prisma.$transaction(async (tx) => {
      const existingInvoice = await tx.platformSubscriptionInvoice.findUnique({
        where: {
          tenantId_reference: {
            tenantId,
            reference,
          },
        },
      });

      if (existingInvoice) {
        return existingInvoice;
      }

      const invoice = await tx.platformSubscriptionInvoice.create({
        data: {
          tenantId,
          reference,
          amountMinor: effectivePrice.priceMinor,
          currencyCode: effectivePrice.currencyCode,
          status: PlatformInvoiceStatus.ISSUED,
          dueDate: subscription.currentPeriodEnd,
        },
      });

      await tx.platformAuditEvent.create({
        data: {
          operatorId: context.platformOperatorId,
          action: 'TENANT_SUBSCRIPTION_INVOICE_ISSUED',
          entityType: 'PlatformSubscriptionInvoice',
          entityId: invoice.id,
          metadata: {
            tenantId,
            subscriptionId: subscription.id,
            platformPlanCode: subscription.platformPlan.code,
            reference,
            amountMinor: invoice.amountMinor,
            currencyCode: invoice.currencyCode,
            periodStart: subscription.currentPeriodStart.toISOString(),
            periodEnd: subscription.currentPeriodEnd.toISOString(),
            priceSource: effectivePrice.source,
            marketCode: effectivePrice.market?.code ?? null,
            operatorRole: context.role,
          },
        },
      });

      return invoice;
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
  }

  private withEffectivePrice<
    T extends {
      tenant: {
        baseCurrency: string;
        marketProfile?: { code: string; name: string } | null;
        marketSettings?: {
          baseCurrency: string;
          marketProfile?: { code: string; name: string } | null;
        } | null;
      };
      platformPlan: Parameters<typeof effectivePlanPrice>[0];
    },
  >(subscription: T) {
    return {
      ...subscription,
      effectivePrice: this.effectivePrice(subscription),
    };
  }

  private effectivePrice(subscription: {
    tenant: {
      baseCurrency: string;
      marketProfile?: { code: string; name: string } | null;
      marketSettings?: {
        baseCurrency: string;
        marketProfile?: { code: string; name: string } | null;
      } | null;
    };
    platformPlan: Parameters<typeof effectivePlanPrice>[0];
  }) {
    return effectivePlanPrice(subscription.platformPlan, {
      baseCurrency:
        subscription.tenant.marketSettings?.baseCurrency ?? subscription.tenant.baseCurrency,
      marketProfile:
        subscription.tenant.marketSettings?.marketProfile ??
        subscription.tenant.marketProfile ??
        null,
    });
  }

  private invoiceReference(subscription: { currentPeriodStart: Date; currentPeriodEnd: Date }) {
    return `ORDRA-SUB-${this.dateKey(subscription.currentPeriodStart)}-${this.dateKey(subscription.currentPeriodEnd)}`;
  }

  private dateKey(date: Date) {
    return date.toISOString().slice(0, 10).replaceAll('-', '');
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
