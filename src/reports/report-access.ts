import { Prisma } from '@prisma/client';
import { TenantContext } from '../tenancy/tenancy.service';

export function visibleReportWhere(context: TenantContext): Prisma.SavedReportWhereInput {
  return {
    tenantId: context.tenantId,
    status: 'ACTIVE',
    OR: [{ isShared: true }, ...(context.userId ? [{ createdByUserId: context.userId }] : [])],
  };
}
