import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PlatformOperatorRole } from '@prisma/client';
import { PlatformAuthGuard } from '../platform-auth/platform-auth.guard';
import { PlatformAuthenticatedRequest } from '../platform-auth/platform-auth.types';
import { PlatformRoleGuard } from '../platform-auth/platform-role.guard';
import { RequirePlatformRole } from '../platform-auth/require-platform-role.decorator';
import { ChangeSubscriptionPlanDto } from './dto/change-subscription-plan.dto';
import { ChangeSubscriptionStatusDto } from './dto/change-subscription-status.dto';
import { PlatformSubscriptionsService } from './platform-subscriptions.service';

@UseGuards(PlatformAuthGuard, PlatformRoleGuard)
@Controller('platform/subscriptions')
export class PlatformSubscriptionsController {
  constructor(private readonly subscriptions: PlatformSubscriptionsService) {}

  @Get()
  @RequirePlatformRole(
    PlatformOperatorRole.OWNER,
    PlatformOperatorRole.ADMIN,
    PlatformOperatorRole.BILLING,
  )
  listSubscriptions() {
    return this.subscriptions.listSubscriptions();
  }

  @Get('tenants/:tenantId/current')
  @RequirePlatformRole(
    PlatformOperatorRole.OWNER,
    PlatformOperatorRole.ADMIN,
    PlatformOperatorRole.BILLING,
  )
  getTenantSubscription(@Param('tenantId') tenantId: string) {
    return this.subscriptions.getTenantSubscription(tenantId);
  }

  @Post('tenants/:tenantId/change-plan')
  @RequirePlatformRole(
    PlatformOperatorRole.OWNER,
    PlatformOperatorRole.ADMIN,
    PlatformOperatorRole.BILLING,
  )
  changeTenantPlan(
    @Req() request: PlatformAuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body() dto: ChangeSubscriptionPlanDto,
  ) {
    return this.subscriptions.changeTenantPlan(request.platformAuth!, tenantId, dto);
  }

  @Post('tenants/:tenantId/change-status')
  @RequirePlatformRole(
    PlatformOperatorRole.OWNER,
    PlatformOperatorRole.ADMIN,
    PlatformOperatorRole.BILLING,
  )
  changeSubscriptionStatus(
    @Req() request: PlatformAuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body() dto: ChangeSubscriptionStatusDto,
  ) {
    return this.subscriptions.changeSubscriptionStatus(request.platformAuth!, tenantId, dto);
  }

  @Post('tenants/:tenantId/current/invoice')
  @RequirePlatformRole(
    PlatformOperatorRole.OWNER,
    PlatformOperatorRole.ADMIN,
    PlatformOperatorRole.BILLING,
  )
  issueCurrentInvoice(
    @Req() request: PlatformAuthenticatedRequest,
    @Param('tenantId') tenantId: string,
  ) {
    return this.subscriptions.issueCurrentInvoice(request.platformAuth!, tenantId);
  }
}
