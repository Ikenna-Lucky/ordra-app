import { Body, Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PlatformOperatorRole } from '@prisma/client';
import { PlatformAuthGuard } from '../platform-auth/platform-auth.guard';
import { PlatformAuthenticatedRequest } from '../platform-auth/platform-auth.types';
import { PlatformRoleGuard } from '../platform-auth/platform-role.guard';
import { RequirePlatformRole } from '../platform-auth/require-platform-role.decorator';
import { TenantLifecycleDto } from './dto/tenant-lifecycle.dto';
import { PlatformTenantsService } from './platform-tenants.service';

@UseGuards(PlatformAuthGuard, PlatformRoleGuard)
@Controller('platform/tenants')
export class PlatformTenantsController {
  constructor(private readonly tenants: PlatformTenantsService) {}

  @Post(':tenantId/suspend')
  @RequirePlatformRole(PlatformOperatorRole.OWNER, PlatformOperatorRole.ADMIN)
  suspendTenant(
    @Req() request: PlatformAuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body() dto: TenantLifecycleDto,
  ) {
    return this.tenants.suspendTenant(request.platformAuth!, tenantId, dto);
  }

  @Post(':tenantId/reactivate')
  @RequirePlatformRole(PlatformOperatorRole.OWNER, PlatformOperatorRole.ADMIN)
  reactivateTenant(
    @Req() request: PlatformAuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body() dto: TenantLifecycleDto,
  ) {
    return this.tenants.reactivateTenant(request.platformAuth!, tenantId, dto);
  }
}
