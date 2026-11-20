import { UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { AuthenticatedRequest } from '../auth/auth.types';
import { TenantContext } from './tenancy.service';

export function tenantContextFromRequest(request: Request): TenantContext {
  const authenticatedRequest = request as AuthenticatedRequest;

  if (authenticatedRequest.auth) {
    return {
      tenantId: authenticatedRequest.auth.tenantId,
      userId: authenticatedRequest.auth.userId,
      membershipId: authenticatedRequest.auth.membershipId,
      locationAccess: authenticatedRequest.auth.locationAccess,
      postingRequest: authenticatedRequest.auth.postingRequest,
    };
  }

  throw new UnauthorizedException('Authenticated tenant context is required.');
}
