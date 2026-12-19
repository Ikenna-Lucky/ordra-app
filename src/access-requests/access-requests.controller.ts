import { EndpointPolicy } from '../access/route-policy.guard';
import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PlatformOperatorRole } from '@prisma/client';
import { PlatformAuthGuard } from '../platform-auth/platform-auth.guard';
import { PlatformRoleGuard } from '../platform-auth/platform-role.guard';
import { RequirePlatformRole } from '../platform-auth/require-platform-role.decorator';
import { PlatformAuthenticatedRequest } from '../platform-auth/platform-auth.types';
import {
  CreateAccessRequestDto,
  ApproveAccessRequestDto,
  AcceptInvitationDto,
} from './access-request.dto';
import { AccessRequestsService } from './access-requests.service';
import { AccessRequestThrottleGuard } from './access-request-throttle.guard';
@Controller('access-requests')
@EndpointPolicy('public')
export class AccessRequestsController {
  constructor(private readonly requests: AccessRequestsService) {}
  @Post()
  @UseGuards(AccessRequestThrottleGuard)
  create(@Body() dto: CreateAccessRequestDto) {
    return this.requests.create(dto);
  }
  @Post('accept-invitation')
  @UseGuards(AccessRequestThrottleGuard)
  accept(@Body() dto: AcceptInvitationDto) {
    return this.requests.accept(dto);
  }
}
@Controller('platform/access-requests')
@UseGuards(PlatformAuthGuard, PlatformRoleGuard)
@RequirePlatformRole(PlatformOperatorRole.OWNER, PlatformOperatorRole.ADMIN)
export class AccessRequestReviewController {
  constructor(private readonly requests: AccessRequestsService) {}
  @Get('delivery-status') deliveryStatus() {
    return this.requests.deliveryStatus();
  }
  @Post(':id/resend-invitation') resend(
    @Param('id') id: string,
    @Req() request: PlatformAuthenticatedRequest,
  ) {
    return this.requests.resendInvitation(id, request.platformAuth!.platformOperatorId);
  }
  @Get() list() {
    return this.requests.list();
  }
  @Post(':id/approve') approve(
    @Param('id') id: string,
    @Body() dto: ApproveAccessRequestDto,
    @Req() request: PlatformAuthenticatedRequest,
  ) {
    return this.requests.approve(id, dto, request.platformAuth!.platformOperatorId);
  }
  @Post(':id/reject') reject(
    @Param('id') id: string,
    @Req() request: PlatformAuthenticatedRequest,
  ) {
    return this.requests.reject(id, request.platformAuth!.platformOperatorId);
  }
}
