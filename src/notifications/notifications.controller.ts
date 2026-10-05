import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';
import { UpdateNotificationPreferenceDto } from './dto/update-notification-preference.dto';
import { NotificationsService } from './notifications.service';

@UseGuards(AccessGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermission('notifications.read')
  listMyNotifications(@Req() request: Request, @Query() query: ListNotificationsQueryDto) {
    return this.notifications.listMyNotifications(tenantContextFromRequest(request), query);
  }

  @Get('unread-count')
  @RequirePermission('notifications.read')
  getUnreadCount(@Req() request: Request) {
    return this.notifications.getUnreadCount(tenantContextFromRequest(request));
  }

  @Get('preferences')
  @RequirePermission('notifications.read')
  listMyPreferences(@Req() request: Request) {
    return this.notifications.listMyPreferences(tenantContextFromRequest(request));
  }

  @Post('preferences')
  @RequirePermission('notifications.read')
  updateMyPreference(@Req() request: Request, @Body() dto: UpdateNotificationPreferenceDto) {
    return this.notifications.updateMyPreference(tenantContextFromRequest(request), dto);
  }

  @Post('read-all')
  @RequirePermission('notifications.read')
  markAllNotificationsRead(@Req() request: Request) {
    return this.notifications.markAllNotificationsRead(tenantContextFromRequest(request));
  }

  @Post(':notificationId/read')
  @RequirePermission('notifications.read')
  markNotificationRead(@Req() request: Request, @Param('notificationId') notificationId: string) {
    return this.notifications.markNotificationRead(
      tenantContextFromRequest(request),
      notificationId,
    );
  }
}
