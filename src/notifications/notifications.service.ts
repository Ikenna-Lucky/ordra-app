import { Injectable, NotFoundException } from '@nestjs/common';
import { MembershipStatus, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';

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

  listMyNotifications(context: TenantContext, query: ListNotificationsQueryDto) {
    return this.prisma.notification.findMany({
      where: {
        tenantId: context.tenantId,
        recipientUserId: context.userId,
        ...(query.unreadOnly ? { readAt: null } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.take ?? 50,
    });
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

    // The creator supplies tenant and recipient explicitly so workflow modules can notify another user.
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
}
