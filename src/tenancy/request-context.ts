import { BadRequestException } from '@nestjs/common';
import { Request } from 'express';
import { TenantContext } from './tenancy.service';

function headerValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export function tenantContextFromRequest(request: Request): TenantContext {
  const tenantId = headerValue(request.headers['x-tenant-id']);
  const userId = headerValue(request.headers['x-user-id']);
  const branchId = headerValue(request.headers['x-branch-id']);
  const warehouseId = headerValue(request.headers['x-warehouse-id']);

  if (!tenantId) {
    throw new BadRequestException('x-tenant-id header is required.');
  }

  return {
    tenantId,
    userId,
    branchId,
    warehouseId
  };
}
