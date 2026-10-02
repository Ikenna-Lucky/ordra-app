import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { PrismaService } from '../database/prisma.service';
import { REQUIRED_PERMISSION_KEY } from '../common/decorators/require-permission.decorator';
import { OrdraPermissionKey } from './permissions';

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService
  ) {}

  async canActivate(context: ExecutionContext) {
    const requiredPermission = this.reflector.getAllAndOverride<OrdraPermissionKey>(
      REQUIRED_PERMISSION_KEY,
      [context.getHandler(), context.getClass()]
    );

    if (!requiredPermission) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const tenantId = request.headers['x-tenant-id'];
    const userId = request.headers['x-user-id'];

    if (typeof tenantId !== 'string' || typeof userId !== 'string') {
      throw new UnauthorizedException('x-tenant-id and x-user-id headers are required.');
    }

    const membership = await this.prisma.membership.findFirst({
      where: {
        tenantId,
        userId,
        status: 'ACTIVE',
        roles: {
          some: {
            role: {
              tenantId,
              permissions: {
                some: {
                  permission: {
                    key: requiredPermission
                  }
                }
              }
            }
          }
        }
      },
      select: { id: true }
    });

    if (!membership) {
      throw new ForbiddenException(`Missing required permission: ${requiredPermission}`);
    }

    return true;
  }
}
