import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformOperatorRole } from '@prisma/client';
import { PlatformRoleGuard } from './platform-role.guard';
import { PlatformAuthenticatedRequest } from './platform-auth.types';

describe('PlatformRoleGuard', () => {
  it('allows platform operators with a required role', () => {
    const guard = new PlatformRoleGuard(reflector([PlatformOperatorRole.ADMIN]));
    const request = {
      platformAuth: {
        role: PlatformOperatorRole.ADMIN,
      },
    } as PlatformAuthenticatedRequest;

    expect(guard.canActivate(executionContext(request))).toBe(true);
  });

  it('rejects platform operators without a required role', () => {
    const guard = new PlatformRoleGuard(reflector([PlatformOperatorRole.ADMIN]));
    const request = {
      platformAuth: {
        role: PlatformOperatorRole.SUPPORT,
      },
    } as PlatformAuthenticatedRequest;

    expect(() => guard.canActivate(executionContext(request))).toThrow(ForbiddenException);
  });
});

function reflector(roles: PlatformOperatorRole[]): Reflector {
  return {
    getAllAndOverride: jest.fn().mockReturnValue(roles),
  } as unknown as Reflector;
}

function executionContext(request: PlatformAuthenticatedRequest) {
  return {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as never;
}
