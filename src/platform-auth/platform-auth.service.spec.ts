import { UnauthorizedException } from '@nestjs/common';
import { PlatformOperatorRole, PlatformOperatorStatus } from '@prisma/client';
import { PlatformAuthService } from './platform-auth.service';

describe('PlatformAuthService', () => {
  it('creates a platform session for an active operator and audits login', async () => {
    const operator = {
      id: 'operator_1',
      email: 'ops@ordra.test',
      displayName: 'Ops Admin',
      passwordHash: 'hash_1',
      role: PlatformOperatorRole.ADMIN,
      status: PlatformOperatorStatus.ACTIVE,
    };
    const prisma = {
      platformOperator: {
        findUnique: jest.fn().mockResolvedValue(operator),
      },
      platformSession: {
        create: jest.fn().mockResolvedValue({ id: 'platform_session_1' }),
      },
      platformAuditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const passwords = {
      verifyPassword: jest.fn().mockResolvedValue(true),
    };
    const sessionTokens = {
      createToken: jest.fn().mockReturnValue('ordra_platform_token_1'),
      hashToken: jest.fn().mockReturnValue('token_hash_1'),
    };
    const service = new PlatformAuthService(
      prisma as never,
      passwords as never,
      sessionTokens as never,
    );

    const result = await service.login({ email: 'Ops@Ordra.Test', password: 'password123' });

    expect(prisma.platformOperator.findUnique).toHaveBeenCalledWith({
      where: { email: 'ops@ordra.test' },
    });
    expect(sessionTokens.createToken).toHaveBeenCalledWith('ordra_platform');
    expect(prisma.platformSession.create).toHaveBeenCalledWith({
      data: {
        operatorId: 'operator_1',
        tokenHash: 'token_hash_1',
        expiresAt: expect.any(Date) as Date,
      },
    });
    expect(prisma.platformAuditEvent.create).toHaveBeenCalledWith({
      data: {
        operatorId: 'operator_1',
        action: 'PLATFORM_SESSION_CREATED',
        entityType: 'PlatformSession',
        entityId: 'platform_session_1',
        metadata: {
          expiresAt: expect.any(String) as string,
        },
      },
    });
    expect(result).toMatchObject({
      accessToken: 'ordra_platform_token_1',
      operatorId: 'operator_1',
      email: 'ops@ordra.test',
      displayName: 'Ops Admin',
      role: PlatformOperatorRole.ADMIN,
    });
  });

  it('rejects disabled operators without creating a session', async () => {
    const prisma = {
      platformOperator: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'operator_1',
          email: 'ops@ordra.test',
          passwordHash: 'hash_1',
          status: PlatformOperatorStatus.DISABLED,
        }),
      },
      platformSession: {
        create: jest.fn(),
      },
      platformAuditEvent: {
        create: jest.fn(),
      },
    };
    const service = new PlatformAuthService(
      prisma as never,
      { verifyPassword: jest.fn() } as never,
      { createToken: jest.fn(), hashToken: jest.fn() } as never,
    );

    await expect(
      service.login({ email: 'ops@ordra.test', password: 'password123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.platformSession.create).not.toHaveBeenCalled();
  });

  it('finds active platform sessions from platform bearer tokens only', async () => {
    const session = {
      id: 'platform_session_1',
      operatorId: 'operator_1',
      operator: {
        id: 'operator_1',
        status: PlatformOperatorStatus.ACTIVE,
      },
    };
    const prisma = {
      platformSession: {
        findFirst: jest.fn().mockResolvedValue(session),
      },
    };
    const sessionTokens = {
      bearerToken: jest.fn().mockReturnValue('ordra_platform_token_1'),
      hashToken: jest.fn().mockReturnValue('token_hash_1'),
    };
    const service = new PlatformAuthService(prisma as never, {} as never, sessionTokens as never);

    await expect(
      service.findActiveSessionFromAuthorizationHeader('Bearer ordra_platform_token_1'),
    ).resolves.toBe(session);

    expect(sessionTokens.bearerToken).toHaveBeenCalledWith(
      'Bearer ordra_platform_token_1',
      'ordra_platform',
    );
    expect(prisma.platformSession.findFirst).toHaveBeenCalledWith({
      where: {
        tokenHash: 'token_hash_1',
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) as Date },
        operator: { status: PlatformOperatorStatus.ACTIVE },
      },
      include: {
        operator: true,
      },
    });
  });

  it('revokes a platform session and audits logout', async () => {
    const prisma = {
      platformSession: {
        update: jest.fn().mockResolvedValue({
          id: 'platform_session_1',
          operatorId: 'operator_1',
        }),
      },
      platformAuditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const service = new PlatformAuthService(prisma as never, {} as never, {} as never);

    await expect(service.revokeSession('platform_session_1')).resolves.toEqual({ revoked: true });

    expect(prisma.platformSession.update).toHaveBeenCalledWith({
      where: { id: 'platform_session_1' },
      data: { revokedAt: expect.any(Date) as Date },
    });
    expect(prisma.platformAuditEvent.create).toHaveBeenCalledWith({
      data: {
        operatorId: 'operator_1',
        action: 'PLATFORM_SESSION_REVOKED',
        entityType: 'PlatformSession',
        entityId: 'platform_session_1',
        metadata: {},
      },
    });
  });
});
