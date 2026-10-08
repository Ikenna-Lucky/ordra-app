import { Body, Controller, Get, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreateBranchDto } from './dto/create-branch.dto';
import { CreateWarehouseDto } from './dto/create-warehouse.dto';
import { ProvisionTenantDto } from './dto/provision-tenant.dto';
import { UpdateTenantMarketSettingsDto } from './dto/update-tenant-market-settings.dto';
import { TenantsService } from './tenants.service';

@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Post('provision')
  provisionTenant(@Body() dto: ProvisionTenantDto) {
    return this.tenants.provisionTenant(dto);
  }

  @Get('current/structure')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  getStructure(@Req() request: Request) {
    return this.tenants.getStructure(tenantContextFromRequest(request));
  }

  @Get('current/health-summary')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  getHealthSummary(@Req() request: Request) {
    return this.tenants.getHealthSummary(tenantContextFromRequest(request));
  }

  @Get('current/market-settings')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  getMarketSettings(@Req() request: Request) {
    return this.tenants.getMarketSettings(tenantContextFromRequest(request));
  }

  @Patch('current/market-settings')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  updateMarketSettings(
    @Req() request: Request,
    @Body() dto: UpdateTenantMarketSettingsDto,
  ) {
    return this.tenants.updateMarketSettings(tenantContextFromRequest(request), dto);
  }

  @Post('current/branches')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  createBranch(@Req() request: Request, @Body() dto: CreateBranchDto) {
    return this.tenants.createBranch(tenantContextFromRequest(request), dto);
  }

  @Post('current/warehouses')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  createWarehouse(@Req() request: Request, @Body() dto: CreateWarehouseDto) {
    return this.tenants.createWarehouse(tenantContextFromRequest(request), dto);
  }
}
