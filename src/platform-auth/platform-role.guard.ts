import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformOperatorRole } from '@prisma/client';
import { PlatformAuthenticatedRequest } from './platform-auth.types';
import { REQUIRED_PLATFORM_ROLES_KEY } from './require-platform-role.decorator';

@Injectable()
export class PlatformRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const roles =
      this.reflector.getAllAndOverride<PlatformOperatorRole[]>(REQUIRED_PLATFORM_ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (roles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<PlatformAuthenticatedRequest>();
    const operatorRole = request.platformAuth?.role;

    if (!operatorRole || !roles.includes(operatorRole)) {
      throw new ForbiddenException('Platform operator role is not allowed for this action.');
    }

    return true;
  }
}
