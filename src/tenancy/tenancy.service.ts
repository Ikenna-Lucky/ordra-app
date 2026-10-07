import { Injectable } from '@nestjs/common';

export type TenantContext = {
  tenantId: string;
  branchId?: string;
  warehouseId?: string;
  userId?: string;
  membershipId?: string;
};

@Injectable()
export class TenancyService {
  assertTenantContext(context: Partial<TenantContext>): TenantContext {
    if (!context.tenantId) {
      throw new Error('Tenant context is required.');
    }

    return {
      tenantId: context.tenantId,
      branchId: context.branchId,
      warehouseId: context.warehouseId,
      userId: context.userId,
      membershipId: context.membershipId,
    };
  }
}
