import { EndpointPolicy } from '../access/route-policy.guard';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'crypto';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { AllowScopedLocations } from '../common/decorators/require-all-locations.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreateBranchDto } from './dto/create-branch.dto';
import { CreateWarehouseDto } from './dto/create-warehouse.dto';
import { ProvisionTenantDto } from './dto/provision-tenant.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';
import { UpdateDocumentSequenceDto } from './dto/update-document-sequence.dto';
import { UpdateTenantMarketSettingsDto } from './dto/update-tenant-market-settings.dto';
import { UpdateWarehouseDto } from './dto/update-warehouse.dto';
import { TenantsService } from './tenants.service';

@Controller('tenants')
export class TenantsController {
  constructor(
    private readonly tenants: TenantsService,
    private readonly config: ConfigService,
  ) {}

  @EndpointPolicy('provisioning-token')
  @Post('provision')
  provisionTenant(
    @Body() dto: ProvisionTenantDto,
    @Headers('x-ordra-provisioning-token') suppliedToken?: string,
  ) {
    const expectedToken = this.config.get<string>('TENANT_PROVISIONING_TOKEN');
    if (expectedToken) {
      const suppliedHash = createHash('sha256')
        .update(suppliedToken ?? '')
        .digest();
      const expectedHash = createHash('sha256').update(expectedToken).digest();
      if (!timingSafeEqual(suppliedHash, expectedHash)) {
        throw new UnauthorizedException('Workspace provisioning is unavailable.');
      }
    } else {
      throw new UnauthorizedException('Workspace provisioning is unavailable.');
    }
    return this.tenants.provisionTenant(dto);
  }

  @Get('current/structure')
  @AllowScopedLocations()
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

  @Get('current/market-profiles')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  listMarketProfiles() {
    return this.tenants.listMarketProfiles();
  }

  @Patch('current/market-settings')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  updateMarketSettings(@Req() request: Request, @Body() dto: UpdateTenantMarketSettingsDto) {
    return this.tenants.updateMarketSettings(tenantContextFromRequest(request), dto);
  }

  @Get('current/document-sequences')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  listDocumentSequences(@Req() request: Request) {
    return this.tenants.listDocumentSequences(tenantContextFromRequest(request));
  }

  @Patch('current/document-sequences/:documentType')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  updateDocumentSequence(
    @Req() request: Request,
    @Param('documentType') documentType: string,
    @Body() dto: UpdateDocumentSequenceDto,
  ) {
    return this.tenants.updateDocumentSequence(
      tenantContextFromRequest(request),
      documentType,
      dto,
    );
  }

  @Post('current/branches')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  createBranch(@Req() request: Request, @Body() dto: CreateBranchDto) {
    return this.tenants.createBranch(tenantContextFromRequest(request), dto);
  }

  @Patch('current/branches/:branchId')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  updateBranch(
    @Req() request: Request,
    @Param('branchId') branchId: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.tenants.updateBranch(tenantContextFromRequest(request), branchId, dto);
  }

  @Patch('current/branches/:branchId/deactivate')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  deactivateBranch(@Req() request: Request, @Param('branchId') branchId: string) {
    return this.tenants.deactivateBranch(tenantContextFromRequest(request), branchId);
  }

  @Post('current/warehouses')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  createWarehouse(@Req() request: Request, @Body() dto: CreateWarehouseDto) {
    return this.tenants.createWarehouse(tenantContextFromRequest(request), dto);
  }

  @Patch('current/warehouses/:warehouseId')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  updateWarehouse(
    @Req() request: Request,
    @Param('warehouseId') warehouseId: string,
    @Body() dto: UpdateWarehouseDto,
  ) {
    return this.tenants.updateWarehouse(tenantContextFromRequest(request), warehouseId, dto);
  }

  @Patch('current/warehouses/:warehouseId/deactivate')
  @UseGuards(AccessGuard)
  @RequirePermission('tenant.structure.manage')
  deactivateWarehouse(@Req() request: Request, @Param('warehouseId') warehouseId: string) {
    return this.tenants.deactivateWarehouse(tenantContextFromRequest(request), warehouseId);
  }
}
