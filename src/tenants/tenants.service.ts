import { Injectable, NotFoundException } from '@nestjs/common';
import { BackgroundJobStatus, EmailDispatchStatus, Prisma } from '@prisma/client';
import { ORDRA_PERMISSIONS } from '../access/permissions';
import { PasswordService } from '../auth/password.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateBranchDto } from './dto/create-branch.dto';
import { CreateWarehouseDto } from './dto/create-warehouse.dto';
import { ProvisionTenantDto } from './dto/provision-tenant.dto';

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
  ) {}

  async provisionTenant(dto: ProvisionTenantDto) {
    const passwordHash = await this.passwords.hashPassword(dto.adminPassword);

    const result = await this.prisma.$transaction(async (tx) => {
      for (const permission of ORDRA_PERMISSIONS) {
        await tx.permission.upsert({
          where: { key: permission.key },
          update: { description: permission.description },
          create: permission,
        });
      }

      const market = await this.resolveMarketProfile(tx, dto);

      const tenant = await tx.tenant.create({
        data: {
          name: dto.tenantName,
          slug: dto.tenantSlug,
          marketProfileId: market.id,
          countryCode: market.countryCode,
          baseCurrency: market.baseCurrency,
        },
      });

      const branch = await tx.branch.create({
        data: {
          tenantId: tenant.id,
          name: dto.branchName ?? 'Main Branch',
          code: dto.branchCode ?? 'MAIN',
        },
      });

      const warehouse = await tx.warehouse.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          name: dto.warehouseName ?? 'Main Warehouse',
          code: dto.warehouseCode ?? 'MAIN',
        },
      });

      const admin = await tx.user.upsert({
        where: { email: dto.adminEmail.toLowerCase() },
        update: { displayName: dto.adminDisplayName, passwordHash },
        create: {
          email: dto.adminEmail.toLowerCase(),
          displayName: dto.adminDisplayName,
          passwordHash,
        },
      });

      const adminRole = await tx.role.create({
        data: {
          tenantId: tenant.id,
          name: 'Tenant Admin',
          description: 'Full tenant administrator for the first Ordra workspace.',
          isSystem: true,
          permissions: {
            create: ORDRA_PERMISSIONS.map((permission) => ({
              permission: { connect: { key: permission.key } },
            })),
          },
        },
      });

      const membership = await tx.membership.create({
        data: {
          tenantId: tenant.id,
          userId: admin.id,
          status: 'ACTIVE',
          roles: {
            create: {
              roleId: adminRole.id,
            },
          },
          branchScopes: {
            create: {
              branchId: branch.id,
            },
          },
          warehouseScopes: {
            create: {
              warehouseId: warehouse.id,
            },
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: tenant.id,
          userId: admin.id,
          action: 'TENANT_PROVISIONED',
          entityType: 'Tenant',
          entityId: tenant.id,
          metadata: {
            tenantSlug: tenant.slug,
            marketCode: market.code,
            countryCode: tenant.countryCode,
            baseCurrency: tenant.baseCurrency,
            branchCode: branch.code,
            warehouseCode: warehouse.code,
          },
        },
      });

      return { tenant, branch, warehouse, admin, adminRole, membership };
    });

    return result;
  }

  async getStructure(context: TenantContext) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: context.tenantId },
      include: {
        marketProfile: true,
        branches: { orderBy: { code: 'asc' } },
        warehouses: { orderBy: { code: 'asc' } },
      },
    });

    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    return tenant;
  }

  async getHealthSummary(context: TenantContext) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: context.tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        marketProfile: true,
        countryCode: true,
        baseCurrency: true,
        createdAt: true,
      },
    });

    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    const [
      activeMembershipCount,
      disabledMembershipCount,
      branchCount,
      warehouseCount,
      failedJobCount,
      queuedJobCount,
      failedEmailDispatchCount,
      queuedExportCount,
      queuedDocumentRenderCount,
      queuedReportSnapshotCount,
    ] = await Promise.all([
      this.prisma.membership.count({
        where: { tenantId: context.tenantId, status: 'ACTIVE' },
      }),
      this.prisma.membership.count({
        where: { tenantId: context.tenantId, status: 'DISABLED' },
      }),
      this.prisma.branch.count({
        where: { tenantId: context.tenantId, isActive: true },
      }),
      this.prisma.warehouse.count({
        where: { tenantId: context.tenantId, isActive: true },
      }),
      this.prisma.backgroundJob.count({
        where: { tenantId: context.tenantId, status: BackgroundJobStatus.FAILED },
      }),
      this.prisma.backgroundJob.count({
        where: { tenantId: context.tenantId, status: BackgroundJobStatus.QUEUED },
      }),
      this.prisma.emailDispatch.count({
        where: { tenantId: context.tenantId, status: EmailDispatchStatus.FAILED },
      }),
      this.prisma.exportJob.count({
        where: { tenantId: context.tenantId, status: 'QUEUED' },
      }),
      this.prisma.documentRender.count({
        where: { tenantId: context.tenantId, status: 'QUEUED' },
      }),
      this.prisma.reportSnapshot.count({
        where: { tenantId: context.tenantId, status: 'QUEUED' },
      }),
    ]);

    // This is a tenant-admin view today; platform-wide health requires separate platform auth.
    return {
      tenant,
      users: {
        activeMembershipCount,
        disabledMembershipCount,
      },
      structure: {
        branchCount,
        warehouseCount,
      },
      jobs: {
        failedJobCount,
        queuedJobCount,
      },
      communication: {
        failedEmailDispatchCount,
      },
      queuedWork: {
        queuedExportCount,
        queuedDocumentRenderCount,
        queuedReportSnapshotCount,
      },
    };
  }

  private async resolveMarketProfile(tx: Prisma.TransactionClient, dto: ProvisionTenantDto) {
    const marketCode = (dto.marketCode ?? dto.countryCode ?? 'NG').toUpperCase();
    const marketProfile = await tx.marketProfile.findUnique({
      where: { code: marketCode },
    });

    if (!marketProfile || !marketProfile.isActive) {
      throw new NotFoundException('Active market profile not found.');
    }

    return {
      id: marketProfile.id,
      code: marketProfile.code,
      countryCode: dto.countryCode ?? marketProfile.countryCode,
      baseCurrency: dto.baseCurrency ?? marketProfile.defaultCurrency,
    };
  }

  async createBranch(context: TenantContext, dto: CreateBranchDto) {
    const branch = await this.prisma.branch.create({
      data: {
        tenantId: context.tenantId,
        name: dto.name,
        code: dto.code,
      },
    });

    await this.audit.record(context, {
      action: 'BRANCH_CREATED',
      entityType: 'Branch',
      entityId: branch.id,
      metadata: { code: branch.code, name: branch.name },
    });

    return branch;
  }

  async createWarehouse(context: TenantContext, dto: CreateWarehouseDto) {
    if (dto.branchId) {
      const branch = await this.prisma.branch.findFirst({
        where: { id: dto.branchId, tenantId: context.tenantId },
      });

      if (!branch) {
        throw new NotFoundException('Branch not found for this tenant.');
      }
    }

    const warehouse = await this.prisma.warehouse.create({
      data: {
        tenantId: context.tenantId,
        branchId: dto.branchId,
        name: dto.name,
        code: dto.code,
      },
    });

    await this.audit.record(context, {
      action: 'WAREHOUSE_CREATED',
      entityType: 'Warehouse',
      entityId: warehouse.id,
      metadata: { code: warehouse.code, name: warehouse.name },
    });

    return warehouse;
  }
}
