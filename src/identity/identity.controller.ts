import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { AssignRoleDto } from './dto/assign-role.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { IdentityService } from './identity.service';

@UseGuards(AccessGuard)
@Controller('identity')
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Get('members')
  @RequirePermission('identity.members.manage')
  listMembers(@Req() request: Request) {
    return this.identity.listMembers(tenantContextFromRequest(request));
  }

  @Post('members')
  @RequirePermission('identity.members.manage')
  inviteMember(@Req() request: Request, @Body() dto: InviteMemberDto) {
    return this.identity.inviteMember(tenantContextFromRequest(request), dto);
  }

  @Patch('members/:membershipId/activate')
  @RequirePermission('identity.members.manage')
  activateMember(@Req() request: Request, @Param('membershipId') membershipId: string) {
    return this.identity.activateMember(tenantContextFromRequest(request), membershipId);
  }

  @Post('members/:membershipId/resend-invitation')
  @RequirePermission('identity.members.manage')
  resendInvitation(@Req() request: Request, @Param('membershipId') membershipId: string) {
    return this.identity.resendInvitation(tenantContextFromRequest(request), membershipId);
  }

  @Patch('members/:membershipId/disable')
  @RequirePermission('identity.members.manage')
  disableMember(@Req() request: Request, @Param('membershipId') membershipId: string) {
    return this.identity.disableMember(tenantContextFromRequest(request), membershipId);
  }

  @Post('members/:membershipId/roles')
  @RequirePermission('identity.members.manage')
  assignRole(
    @Req() request: Request,
    @Param('membershipId') membershipId: string,
    @Body() dto: AssignRoleDto,
  ) {
    return this.identity.assignRole(tenantContextFromRequest(request), membershipId, dto);
  }

  @Delete('members/:membershipId/roles/:roleId')
  @RequirePermission('identity.members.manage')
  removeRole(
    @Req() request: Request,
    @Param('membershipId') membershipId: string,
    @Param('roleId') roleId: string,
  ) {
    return this.identity.removeRole(tenantContextFromRequest(request), membershipId, roleId);
  }
}
