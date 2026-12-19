import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
const EXPLICIT_POLICY = 'ordra.explicit-endpoint-policy';
// Public and externally authenticated endpoints must document their exception.
export const EndpointPolicy = (policy: 'public' | 'webhook-signature' | 'provisioning-token') => SetMetadata(EXPLICIT_POLICY, policy);
@Injectable()
export class RoutePolicyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const targets=[context.getHandler(),context.getClass()];
    if(this.reflector.getAllAndOverride(EXPLICIT_POLICY, targets)) return true;
    const guards=this.reflector.getAllAndMerge<Array<{name?:string}>>(GUARDS_METADATA, targets) ?? [];
    if(guards.some(guard=>['AuthGuard','AccessGuard','PlatformAuthGuard'].includes(guard.name ?? ''))) return true;
    throw new ForbiddenException('Access policy is not configured for this operation.');
  }
}
