import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { ORDRA_PERMISSIONS } from './permissions';

@Injectable()
export class AccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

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

    const role = await this.prisma.role.create({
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

    await this.audit.record(context, {
      action: 'ROLE_CREATED',
      entityType: 'Role',
      entityId: role.id,
      metadata: { name: role.name },
    });

    return role;
  }

  async grantPermission(context: TenantContext, roleId: string, permissionKey: string) {
    const role = await this.prisma.role.findFirst({
      where: { id: roleId, tenantId: context.tenantId },
    });

    if (!role) {
      throw new NotFoundException('Role not found for this tenant.');
    }

    await this.syncSystemPermissions();

    const rolePermission = await this.prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: {
          roleId,
          permissionId: (
            await this.prisma.permission.findUniqueOrThrow({
              where: { key: permissionKey },
              select: { id: true },
            })
          ).id,
        },
      },
      update: {},
      create: {
        role: { connect: { id: roleId } },
        permission: { connect: { key: permissionKey } },
      },
    });

    await this.audit.record(context, {
      action: 'ROLE_PERMISSION_GRANTED',
      entityType: 'Role',
      entityId: roleId,
      metadata: { permissionKey },
    });

    return rolePermission;
  }

  async revokePermission(context: TenantContext, roleId: string, permissionKey: string) {
    const role = await this.prisma.role.findFirst({
      where: { id: roleId, tenantId: context.tenantId },
    });

    if (!role) {
      throw new NotFoundException('Role not found for this tenant.');
    }

    const permission = await this.prisma.permission.findUnique({
      where: { key: permissionKey },
      select: { id: true },
    });

    if (!permission) {
      throw new NotFoundException('Permission not found.');
    }

    await this.prisma.rolePermission.delete({
      where: {
        roleId_permissionId: {
          roleId,
          permissionId: permission.id,
        },
      },
    });

    await this.audit.record(context, {
      action: 'ROLE_PERMISSION_REVOKED',
      entityType: 'Role',
      entityId: roleId,
      metadata: { permissionKey },
    });

    return { roleId, permissionKey };
  }
}
