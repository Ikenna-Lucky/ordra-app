import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { AssignRoleDto } from './dto/assign-role.dto';
import { InviteMemberDto } from './dto/invite-member.dto';

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listMembers(context: TenantContext) {
    return this.prisma.membership.findMany({
      where: { tenantId: context.tenantId },
      include: memberInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  async inviteMember(context: TenantContext, dto: InviteMemberDto) {
    await this.validateTenantScopes(context, dto.branchIds ?? [], dto.warehouseIds ?? []);
    await this.validateTenantRoles(context, dto.roleIds ?? []);

    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.upsert({
        where: { email: dto.email.toLowerCase() },
        update: { displayName: dto.displayName },
        create: {
          email: dto.email.toLowerCase(),
          displayName: dto.displayName,
        },
      });

      const membership = await tx.membership.create({
        data: {
          tenantId: context.tenantId,
          userId: user.id,
          status: 'INVITED',
          roles: {
            create: (dto.roleIds ?? []).map((roleId) => ({ roleId })),
          },
          branchScopes: {
            create: (dto.branchIds ?? []).map((branchId) => ({ branchId })),
          },
          warehouseScopes: {
            create: (dto.warehouseIds ?? []).map((warehouseId) => ({ warehouseId })),
          },
        },
        include: memberInclude,
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'MEMBER_INVITED',
          entityType: 'Membership',
          entityId: membership.id,
          metadata: { email: membership.user.email },
        },
      });

      return membership;
    });

    return result;
  }

  async activateMember(context: TenantContext, membershipId: string) {
    const membership = await this.prisma.membership.update({
      where: {
        id: membershipId,
        tenantId: context.tenantId,
      },
      data: { status: 'ACTIVE' },
      include: memberInclude,
    });

    await this.audit.record(context, {
      action: 'MEMBER_ACTIVATED',
      entityType: 'Membership',
      entityId: membership.id,
      metadata: { email: membership.user.email },
    });

    return membership;
  }

  async disableMember(context: TenantContext, membershipId: string) {
    if (membershipId === context.membershipId) {
      throw new BadRequestException('You cannot disable your own membership.');
    }

    await this.assertMembership(context, membershipId);

    const membership = await this.prisma.membership.update({
      where: {
        id: membershipId,
        tenantId: context.tenantId,
      },
      data: { status: 'DISABLED' },
      include: memberInclude,
    });

    await this.audit.record(context, {
      action: 'MEMBER_DISABLED',
      entityType: 'Membership',
      entityId: membership.id,
      metadata: { email: membership.user.email },
    });

    return membership;
  }

  async assignRole(context: TenantContext, membershipId: string, dto: AssignRoleDto) {
    await this.assertMembership(context, membershipId);
    await this.assertRole(context, dto.roleId);

    const assignment = await this.prisma.membershipRole.upsert({
      where: {
        membershipId_roleId: {
          membershipId,
          roleId: dto.roleId,
        },
      },
      update: {},
      create: {
        membershipId,
        roleId: dto.roleId,
      },
    });

    await this.audit.record(context, {
      action: 'MEMBER_ROLE_ASSIGNED',
      entityType: 'Membership',
      entityId: membershipId,
      metadata: { roleId: dto.roleId },
    });

    return assignment;
  }

  async removeRole(context: TenantContext, membershipId: string, roleId: string) {
    await this.assertMembership(context, membershipId);
    await this.assertRole(context, roleId);

    await this.prisma.membershipRole.delete({
      where: {
        membershipId_roleId: {
          membershipId,
          roleId,
        },
      },
    });

    await this.audit.record(context, {
      action: 'MEMBER_ROLE_REMOVED',
      entityType: 'Membership',
      entityId: membershipId,
      metadata: { roleId },
    });

    return { membershipId, roleId };
  }

  private async assertMembership(context: TenantContext, membershipId: string) {
    const membership = await this.prisma.membership.findFirst({
      where: { id: membershipId, tenantId: context.tenantId },
    });

    if (!membership) {
      throw new NotFoundException('Membership not found for this tenant.');
    }

    return membership;
  }

  private async assertRole(context: TenantContext, roleId: string) {
    const role = await this.prisma.role.findFirst({
      where: { id: roleId, tenantId: context.tenantId },
    });

    if (!role) {
      throw new NotFoundException('Role not found for this tenant.');
    }

    return role;
  }

  private async validateTenantScopes(
    context: TenantContext,
    branchIds: string[],
    warehouseIds: string[],
  ) {
    if (branchIds.length > 0) {
      const branchCount = await this.prisma.branch.count({
        where: { tenantId: context.tenantId, id: { in: branchIds } },
      });

      if (branchCount !== new Set(branchIds).size) {
        throw new NotFoundException('One or more branches were not found for this tenant.');
      }
    }

    if (warehouseIds.length > 0) {
      const warehouseCount = await this.prisma.warehouse.count({
        where: { tenantId: context.tenantId, id: { in: warehouseIds } },
      });

      if (warehouseCount !== new Set(warehouseIds).size) {
        throw new NotFoundException('One or more warehouses were not found for this tenant.');
      }
    }
  }

  private async validateTenantRoles(context: TenantContext, roleIds: string[]) {
    if (roleIds.length === 0) {
      return;
    }

    const roleCount = await this.prisma.role.count({
      where: { tenantId: context.tenantId, id: { in: roleIds } },
    });

    if (roleCount !== new Set(roleIds).size) {
      throw new NotFoundException('One or more roles were not found for this tenant.');
    }
  }
}

const memberInclude = {
  user: {
    select: {
      id: true,
      email: true,
      displayName: true,
      createdAt: true,
      updatedAt: true,
    },
  },
  roles: { include: { role: true } },
  branchScopes: { include: { branch: true } },
  warehouseScopes: { include: { warehouse: true } },
} as const;
