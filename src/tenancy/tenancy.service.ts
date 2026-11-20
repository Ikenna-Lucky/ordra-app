import { PostingRequest } from '../idempotency/posting-request';
import { Injectable } from '@nestjs/common';
import { LocationAccess } from './location-access';

export type TenantContext = {
  tenantId: string;
  branchId?: string;
  warehouseId?: string;
  userId?: string;
  membershipId?: string;
  locationAccess?: LocationAccess;
  postingRequest?: PostingRequest;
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
      locationAccess: context.locationAccess,
      postingRequest: context.postingRequest,
    };
  }
}
