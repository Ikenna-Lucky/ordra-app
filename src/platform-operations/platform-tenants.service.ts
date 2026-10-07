import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PlatformOperatorRole, Prisma, TenantStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { PlatformAuthenticatedContext } from '../platform-auth/platform-auth.types';
import { TenantLifecycleDto } from './dto/tenant-lifecycle.dto';

@Injectable()
export class PlatformTenantsService {
  constructor(private readonly prisma: PrismaService) {}

  suspendTenant(context: PlatformAuthenticatedContext, tenantId: string, dto: TenantLifecycleDto) {
    return this.changeTenantStatus(context, tenantId, TenantStatus.SUSPENDED, dto.reason);
  }

  reactivateTenant(
    context: PlatformAuthenticatedContext,
    tenantId: string,
    dto: TenantLifecycleDto,
  ) {
    return this.changeTenantStatus(context, tenantId, TenantStatus.ACTIVE, dto.reason);
  }

  private changeTenantStatus(
    context: PlatformAuthenticatedContext,
    tenantId: string,
    nextStatus: TenantStatus,
    rawReason: string,
  ) {
    const reason = rawReason.trim();

    if (!reason) {
      throw new BadRequestException('A reason is required for tenant lifecycle changes.');
    }

    return this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
      });

      if (!tenant) {
        throw new NotFoundException('Tenant not found.');
      }

      this.assertLifecycleTransition(tenant.status, nextStatus);

      const updatedTenant = await tx.tenant.update({
        where: { id: tenant.id },
        data: { status: nextStatus },
      });

      await tx.platformAuditEvent.create({
        data: {
          operatorId: context.platformOperatorId,
          action: nextStatus === TenantStatus.SUSPENDED ? 'TENANT_SUSPENDED' : 'TENANT_REACTIVATED',
          entityType: 'Tenant',
          entityId: tenant.id,
          metadata: this.lifecycleAuditMetadata(context, tenant, nextStatus, reason),
        },
      });

      return updatedTenant;
    });
  }

  private assertLifecycleTransition(currentStatus: TenantStatus, nextStatus: TenantStatus) {
    if (currentStatus === TenantStatus.ARCHIVED) {
      throw new BadRequestException('Archived tenants cannot be suspended or reactivated.');
    }

    if (currentStatus === nextStatus) {
      throw new BadRequestException(`Tenant is already ${nextStatus.toLowerCase()}.`);
    }

    if (nextStatus === TenantStatus.ACTIVE && currentStatus !== TenantStatus.SUSPENDED) {
      throw new BadRequestException('Only suspended tenants can be reactivated.');
    }
  }

  private lifecycleAuditMetadata(
    context: PlatformAuthenticatedContext,
    tenant: { id: string; name: string; slug: string; status: TenantStatus },
    nextStatus: TenantStatus,
    reason: string,
  ): Prisma.InputJsonObject {
    return {
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
      previousStatus: tenant.status,
      nextStatus,
      reason,
      operatorRole: context.role,
    };
  }
}

export const TENANT_LIFECYCLE_ROLES = [
  PlatformOperatorRole.OWNER,
  PlatformOperatorRole.ADMIN,
] as const;
