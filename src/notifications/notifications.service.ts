import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { MembershipStatus, NotificationType, Prisma } from '@prisma/client';
import { paginatedResponse, paginationFromQuery } from '../common/pagination';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';
import { UpdateNotificationPreferenceDto } from './dto/update-notification-preference.dto';

type CreateNotificationInput = {
  tenantId: string;
  recipientUserId: string;
  notificationType: NotificationType;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
};

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async listMyNotifications(context: TenantContext, query: ListNotificationsQueryDto) {
    const where = {
      tenantId: context.tenantId,
      recipientUserId: context.userId,
      ...(query.unreadOnly ? { readAt: null } : {}),
    };
    const pagination = paginationFromQuery(query);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.notification.count({ where }),
    ]);

    return paginatedResponse(items, pagination, total);
  }

  async getUnreadCount(context: TenantContext) {
    const count = await this.prisma.notification.count({
      where: {
        tenantId: context.tenantId,
        recipientUserId: context.userId,
        readAt: null,
      },
    });

    return { unreadCount: count };
  }

  async markNotificationRead(context: TenantContext, notificationId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: {
        id: notificationId,
        tenantId: context.tenantId,
        recipientUserId: context.userId,
      },
    });

    if (!notification) {
      throw new NotFoundException('Notification not found for this tenant user.');
    }

    if (notification.readAt) {
      return notification;
    }

    return this.prisma.notification.update({
      where: { id: notification.id },
      data: { readAt: new Date() },
    });
  }

  async markAllNotificationsRead(context: TenantContext) {
    const readAt = new Date();
    const result = await this.prisma.notification.updateMany({
      where: {
        tenantId: context.tenantId,
        recipientUserId: context.userId,
        readAt: null,
      },
      data: { readAt },
    });

    return {
      readAt,
      updatedCount: result.count,
    };
  }

  listMyPreferences(context: TenantContext) {
    const userId = this.requireUserId(context);

    return this.prisma.notificationPreference.findMany({
      where: {
        tenantId: context.tenantId,
        userId,
      },
      orderBy: { notificationType: 'asc' },
    });
  }

  async updateMyPreference(context: TenantContext, dto: UpdateNotificationPreferenceDto) {
    if (dto.inAppEnabled === undefined && dto.emailEnabled === undefined) {
      throw new BadRequestException('At least one notification preference channel is required.');
    }

    const userId = this.requireUserId(context);

    return this.prisma.$transaction(async (tx) => {
      const preference = await tx.notificationPreference.upsert({
        where: {
          tenantId_userId_notificationType: {
            tenantId: context.tenantId,
            userId,
            notificationType: dto.notificationType,
          },
        },
        update: {
          ...(dto.inAppEnabled === undefined ? {} : { inAppEnabled: dto.inAppEnabled }),
          ...(dto.emailEnabled === undefined ? {} : { emailEnabled: dto.emailEnabled }),
        },
        create: {
          tenantId: context.tenantId,
          userId,
          notificationType: dto.notificationType,
          inAppEnabled: dto.inAppEnabled ?? true,
          emailEnabled: dto.emailEnabled ?? false,
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'NOTIFICATION_PREFERENCE_UPDATED',
          entityType: 'NotificationPreference',
          entityId: preference.id,
          metadata: {
            notificationType: preference.notificationType,
            inAppEnabled: preference.inAppEnabled,
            emailEnabled: preference.emailEnabled,
          },
        },
      });

      return preference;
    });
  }

  async createNotification(
    input: CreateNotificationInput,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const recipientMembership = await tx.membership.findFirst({
      where: {
        tenantId: input.tenantId,
        userId: input.recipientUserId,
        status: MembershipStatus.ACTIVE,
      },
    });

    if (!recipientMembership) {
      throw new NotFoundException('Notification recipient is not active in this tenant.');
    }

    // Preference-aware dispatchers should check this table before creating in-app items or email jobs.
    return tx.notification.create({
      data: {
        tenantId: input.tenantId,
        recipientUserId: input.recipientUserId,
        notificationType: input.notificationType,
        title: input.title,
        body: input.body,
        entityType: input.entityType,
        entityId: input.entityId,
      },
    });
  }

  private requireUserId(context: TenantContext) {
    if (!context.userId) {
      throw new UnauthorizedException('Authenticated user context is required.');
    }

    return context.userId;
  }
}
