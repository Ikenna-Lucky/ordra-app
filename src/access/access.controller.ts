import { Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { AccessGuard } from './access.guard';
import { AccessService } from './access.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { GrantPermissionDto } from './dto/grant-permission.dto';

@UseGuards(AccessGuard)
@Controller('access')
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Get('permissions')
  @RequirePermission('access.roles.read')
  listPermissions() {
    return this.access.listPermissions();
  }

  @Get('roles')
  @RequirePermission('access.roles.read')
  listRoles(@Req() request: Request) {
    return this.access.listRoles(tenantContextFromRequest(request));
  }

  @Post('roles')
  @RequirePermission('access.roles.manage')
  createRole(@Req() request: Request, @Body() dto: CreateRoleDto) {
    return this.access.createRole(tenantContextFromRequest(request), dto);
  }

  @Post('roles/:roleId/permissions')
  @RequirePermission('access.roles.manage')
  grantPermission(
    @Req() request: Request,
    @Param('roleId') roleId: string,
    @Body() dto: GrantPermissionDto,
  ) {
    return this.access.grantPermission(
      tenantContextFromRequest(request),
      roleId,
      dto.permissionKey,
    );
  }

  @Delete('roles/:roleId/permissions/:permissionKey')
  @RequirePermission('access.roles.manage')
  revokePermission(
    @Req() request: Request,
    @Param('roleId') roleId: string,
    @Param('permissionKey') permissionKey: string,
  ) {
    return this.access.revokePermission(
      tenantContextFromRequest(request),
      roleId,
      permissionKey,
    );
  }
}
