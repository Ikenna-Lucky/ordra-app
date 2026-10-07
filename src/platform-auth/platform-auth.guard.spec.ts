import { UnauthorizedException } from '@nestjs/common';
import { PlatformOperatorRole } from '@prisma/client';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformAuthenticatedRequest } from './platform-auth.types';

describe('PlatformAuthGuard', () => {
  it('attaches platform auth context for an active session', async () => {
    const request = {
      headers: { authorization: 'Bearer ordra_platform_token_1' },
    } as PlatformAuthenticatedRequest;
    const guard = new PlatformAuthGuard({
      findActiveSessionFromAuthorizationHeader: jest.fn().mockResolvedValue({
        id: 'platform_session_1',
        operatorId: 'operator_1',
        operator: {
          email: 'ops@ordra.test',
          displayName: 'Ops Admin',
          role: PlatformOperatorRole.ADMIN,
        },
      }),
    } as never);

    await expect(guard.canActivate(executionContext(request))).resolves.toBe(true);

    expect(request.platformAuth).toEqual({
      platformSessionId: 'platform_session_1',
      platformOperatorId: 'operator_1',
      email: 'ops@ordra.test',
      displayName: 'Ops Admin',
      role: PlatformOperatorRole.ADMIN,
    });
  });

  it('rejects requests without an active platform session', async () => {
    const guard = new PlatformAuthGuard({
      findActiveSessionFromAuthorizationHeader: jest.fn().mockResolvedValue(null),
    } as never);

    await expect(
      guard.canActivate(executionContext({ headers: {} } as PlatformAuthenticatedRequest)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

function executionContext(request: PlatformAuthenticatedRequest) {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as never;
}
