import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { ORDRA_PERMISSIONS } from './permissions';

@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  async syncSystemPermissions() {
    await this.prisma.$transaction(
      ORDRA_PERMISSIONS.map((permission) =>
        this.prisma.permission.upsert({
          where: { key: permission.key },
          update: { description: permission.description },
          create: permission,
        }),
      ),
    );
  }

  async listPermissions() {
    return this.prisma.permission.findMany({
      orderBy: { key: 'asc' },
    });
  }

  async listRoles(context: TenantContext) {
    return this.prisma.role.findMany({
      where: { tenantId: context.tenantId },
      include: {
        permissions: {
          include: { permission: true },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  async createRole(context: TenantContext, dto: CreateRoleDto) {
    await this.syncSystemPermissions();

    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.create({
        data: {
          tenantId: context.tenantId,
          name: dto.name,
          description: dto.description,
          permissions: {
            create: (dto.permissionKeys ?? []).map((key) => ({
              permission: {
                connect: { key },
              },
            })),
          },
        },
        include: {
          permissions: {
            include: { permission: true },
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'ROLE_CREATED',
          entityType: 'Role',
          entityId: role.id,
          metadata: { name: role.name },
        },
      });

      return role;
    });
  }

  async grantPermission(context: TenantContext, roleId: string, permissionKey: string) {
    await this.syncSystemPermissions();

    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.findFirst({
        where: { id: roleId, tenantId: context.tenantId },
      });

      if (!role) {
        throw new NotFoundException('Role not found for this tenant.');
      }

      const permission = await tx.permission.findUniqueOrThrow({
        where: { key: permissionKey },
        select: { id: true },
      });
      const rolePermission = await tx.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId,
            permissionId: permission.id,
          },
        },
        update: {},
        create: {
          role: { connect: { id: roleId } },
          permission: { connect: { key: permissionKey } },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'ROLE_PERMISSION_GRANTED',
          entityType: 'Role',
          entityId: roleId,
          metadata: { permissionKey },
        },
      });

      return rolePermission;
    });
  }

  async revokePermission(context: TenantContext, roleId: string, permissionKey: string) {
    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.findFirst({
        where: { id: roleId, tenantId: context.tenantId },
      });

      if (!role) {
        throw new NotFoundException('Role not found for this tenant.');
      }

      const permission = await tx.permission.findUnique({
        where: { key: permissionKey },
        select: { id: true },
      });

      if (!permission) {
        throw new NotFoundException('Permission not found.');
      }

      await tx.rolePermission.delete({
        where: {
          roleId_permissionId: {
            roleId,
            permissionId: permission.id,
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'ROLE_PERMISSION_REVOKED',
          entityType: 'Role',
          entityId: roleId,
          metadata: { permissionKey },
        },
      });

      return { roleId, permissionKey };
    });
  }
}
