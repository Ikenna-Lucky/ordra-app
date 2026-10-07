import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  it('lists my notifications with a stable paginated response', async () => {
    const notifications = [{ id: 'notification_1' }, { id: 'notification_2' }];
    const prisma = {
      $transaction: jest.fn((operations: Array<Promise<unknown>>) => Promise.all(operations)),
      notification: {
        findMany: jest.fn().mockResolvedValue(notifications),
        count: jest.fn().mockResolvedValue(11),
      },
    };
    const service = new NotificationsService(prisma as never);

    await expect(
      service.listMyNotifications(
        { tenantId: 'tenant_1', userId: 'user_1' },
        { unreadOnly: true, page: 3, pageSize: 4 },
      ),
    ).resolves.toEqual({
      items: notifications,
      page: 3,
      pageSize: 4,
      total: 11,
      totalPages: 3,
    });

    const where = {
      tenantId: 'tenant_1',
      recipientUserId: 'user_1',
      readAt: null,
    };
    expect(prisma.notification.findMany).toHaveBeenCalledWith({
      where,
      orderBy: { createdAt: 'desc' },
      skip: 8,
      take: 4,
    });
    expect(prisma.notification.count).toHaveBeenCalledWith({ where });
  });

  it('keeps take as a pageSize compatibility alias', async () => {
    const prisma = {
      $transaction: jest.fn((operations: Array<Promise<unknown>>) => Promise.all(operations)),
      notification: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const service = new NotificationsService(prisma as never);

    await expect(
      service.listMyNotifications({ tenantId: 'tenant_1', userId: 'user_1' }, { take: 25 }),
    ).resolves.toMatchObject({
      page: 1,
      pageSize: 25,
      total: 0,
      totalPages: 0,
    });

    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 25,
      }),
    );
  });
});
