import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  administrationPermissions,
  assertAdministratorRemains,
  assertDelegable,
} from '../access/administration-policy';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { AssignRoleDto } from './dto/assign-role.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { MemberInvitationsService } from './member-invitations.service';

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invitations: MemberInvitationsService,
  ) {}

  async listMembers(context: TenantContext) {
    return this.prisma.membership.findMany({
      where: { tenantId: context.tenantId },
      select: memberSelect,
      orderBy: { createdAt: 'desc' },
    });
  }

  async inviteMember(context: TenantContext, dto: InviteMemberDto) {
    const result = await this.prisma.$transaction(async (tx) => {
      const permissions = await administrationPermissions(tx, context, 'identity.members.manage');
      await this.validateTenantScopes(context, dto.branchIds ?? [], dto.warehouseIds ?? [], tx);
      for (const roleId of new Set(dto.roleIds ?? [])) {
        const role = await this.assertRole(context, roleId, tx);
        assertDelegable(
          permissions,
          role.permissions.map(({ permission }) => permission.key),
        );
      }
      const user = await tx.user.upsert({
        where: { email: dto.email.toLowerCase() },
        // The user profile is shared across tenants; an invitation only creates membership.
        update: {},
        create: {
          email: dto.email.toLowerCase(),
          displayName: dto.displayName,
        },
      });

      const existingMembership = await tx.membership.findUnique({
        where: { tenantId_userId: { tenantId: context.tenantId, userId: user.id } },
      });
      if (existingMembership) {
        throw new ConflictException('This user already has a membership in this tenant.');
      }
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
        select: memberSelect,
      });

      await this.invitations.enqueue(tx, membership.id);
      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'MEMBER_INVITED',
          entityType: 'Membership',
          entityId: membership.id,
          metadata: {
            email: membership.user.email,
            roleIds: dto.roleIds ?? [],
            branchIds: dto.branchIds ?? [],
            warehouseIds: dto.warehouseIds ?? [],
          },
        },
      });

      return membership;
    });

    return result;
  }

  async activateMember(context: TenantContext, membershipId: string) {
    return this.prisma.$transaction(async (tx) => {
      const permissions = await administrationPermissions(tx, context, 'identity.members.manage');
      const target = await this.assertMembership(context, membershipId, tx);
      if (target.status === 'INVITED' || target.invitationExpiresAt)
        throw new BadRequestException(
          'This member must accept their invitation before they can sign in.',
        );
      assertDelegable(permissions, this.memberPermissions(context, target));
      const membership = await tx.membership.update({
        where: {
          id: membershipId,
          tenantId: context.tenantId,
        },
        data: { status: 'ACTIVE' },
        select: memberSelect,
      });

      await this.recordAudit(tx, context, {
        action: 'MEMBER_ACTIVATED',
        entityType: 'Membership',
        entityId: membership.id,
        metadata: {
          email: membership.user.email,
          previousStatus: target.status,
          status: membership.status,
        },
      });

      return membership;
    });
  }

  async resendInvitation(context: TenantContext, membershipId: string) {
    await this.prisma.$transaction(async (tx) => {
      const permissions = await administrationPermissions(tx, context, 'identity.members.manage');
      const member = await this.assertMembership(context, membershipId, tx);
      assertDelegable(permissions, this.memberPermissions(context, member));
      if (member.status === 'DISABLED' && member.invitationExpiresAt)
        await tx.membership.update({ where: { id: member.id }, data: { status: 'INVITED' } });
      await this.invitations.enqueue(tx, member.id);
      await this.recordAudit(tx, context, {
        action: 'MEMBER_INVITATION_RESENT',
        entityType: 'Membership',
        entityId: member.id,
        metadata: {},
      });
    });
    return { message: 'A new invitation has been queued for delivery.' };
  }

  async disableMember(context: TenantContext, membershipId: string) {
    if (membershipId === context.membershipId) {
      throw new BadRequestException('You cannot disable your own membership.');
    }

    return this.prisma.$transaction(async (tx) => {
      const permissions = await administrationPermissions(tx, context, 'identity.members.manage');
      const target = await this.assertMembership(context, membershipId, tx);
      assertDelegable(permissions, this.memberPermissions(context, target));
      const membership = await tx.membership.update({
        where: {
          id: membershipId,
          tenantId: context.tenantId,
        },
        data: { status: 'DISABLED', invitationHash: null },
        select: memberSelect,
      });

      await assertAdministratorRemains(tx, context.tenantId);
      await tx.session.updateMany({
        where: { tenantId: context.tenantId, membershipId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.recordAudit(tx, context, {
        action: 'MEMBER_DISABLED',
        entityType: 'Membership',
        entityId: membership.id,
        metadata: {
          email: membership.user.email,
          previousStatus: target.status,
          status: membership.status,
        },
      });

      return membership;
    });
  }

  async assignRole(context: TenantContext, membershipId: string, dto: AssignRoleDto) {
    return this.prisma.$transaction(async (tx) => {
      const permissions = await administrationPermissions(tx, context, 'identity.members.manage');
      await this.assertMembership(context, membershipId, tx);
      const role = await this.assertRole(context, dto.roleId, tx);
      assertDelegable(
        permissions,
        role.permissions.map(({ permission }) => permission.key),
      );
      const assignment = await tx.membershipRole.upsert({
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

      await this.recordAudit(tx, context, {
        action: 'MEMBER_ROLE_ASSIGNED',
        entityType: 'Membership',
        entityId: membershipId,
        metadata: { roleId: dto.roleId },
      });

      return assignment;
    });
  }

  async removeRole(context: TenantContext, membershipId: string, roleId: string) {
    return this.prisma.$transaction(async (tx) => {
      const permissions = await administrationPermissions(tx, context, 'identity.members.manage');
      await this.assertMembership(context, membershipId, tx);
      const role = await this.assertRole(context, roleId, tx);
      assertDelegable(
        permissions,
        role.permissions.map(({ permission }) => permission.key),
      );
      const assignment = await tx.membershipRole.findUnique({
        where: { membershipId_roleId: { membershipId, roleId } },
      });
      if (!assignment)
        throw new NotFoundException('Role assignment not found for this membership.');
      await tx.membershipRole.delete({
        where: {
          membershipId_roleId: {
            membershipId,
            roleId,
          },
        },
      });

      await assertAdministratorRemains(tx, context.tenantId);
      await this.recordAudit(tx, context, {
        action: 'MEMBER_ROLE_REMOVED',
        entityType: 'Membership',
        entityId: membershipId,
        metadata: { roleId },
      });

      return { membershipId, roleId };
    });
  }

  private async assertMembership(
    context: TenantContext,
    membershipId: string,
    tx: Prisma.TransactionClient,
  ) {
    const membership = await tx.membership.findFirst({
      where: { id: membershipId, tenantId: context.tenantId },
      include: {
        roles: {
          include: { role: { include: { permissions: { include: { permission: true } } } } },
        },
      },
    });

    if (!membership) {
      throw new NotFoundException('Membership not found for this tenant.');
    }

    return membership;
  }

  private async assertRole(context: TenantContext, roleId: string, tx: Prisma.TransactionClient) {
    const role = await tx.role.findFirst({
      where: { id: roleId, tenantId: context.tenantId },
      include: { permissions: { include: { permission: true } } },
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
    tx: Prisma.TransactionClient,
  ) {
    if (branchIds.length > 0) {
      const branchCount = await tx.branch.count({
        where: { tenantId: context.tenantId, id: { in: branchIds }, isActive: true },
      });

      if (branchCount !== new Set(branchIds).size) {
        throw new NotFoundException('One or more branches were not found for this tenant.');
      }
    }

    if (warehouseIds.length > 0) {
      const warehouseCount = await tx.warehouse.count({
        where: {
          tenantId: context.tenantId,
          id: { in: warehouseIds },
          isActive: true,
          branch: { tenantId: context.tenantId, id: { in: branchIds }, isActive: true },
        },
      });

      if (warehouseCount !== new Set(warehouseIds).size) {
        throw new NotFoundException(
          'One or more warehouses were not found within the selected active branches.',
        );
      }
    }
  }

  private memberPermissions(
    context: TenantContext,
    membership: Prisma.MembershipGetPayload<{
      include: {
        roles: {
          include: { role: { include: { permissions: { include: { permission: true } } } } };
        };
      };
    }>,
  ) {
    return membership.roles
      .filter(({ role }) => role.tenantId === context.tenantId)
      .flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key));
  }

  private recordAudit(
    tx: Prisma.TransactionClient,
    context: TenantContext,
    event: {
      action: string;
      entityType: string;
      entityId: string;
      metadata: Prisma.InputJsonObject;
    },
  ) {
    return tx.auditEvent.create({
      data: { ...event, tenantId: context.tenantId, userId: context.userId },
    });
  }
}

const memberSelect = {
  invitationExpiresAt: true,
  id: true,
  tenantId: true,
  userId: true,
  status: true,
  createdAt: true,
  updatedAt: true,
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
