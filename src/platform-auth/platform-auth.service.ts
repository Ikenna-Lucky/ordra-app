import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PlatformOperatorStatus, Prisma } from '@prisma/client';
import { PasswordService } from '../auth/password.service';
import { SessionTokenService } from '../auth/session-token.service';
import { PrismaService } from '../database/prisma.service';
import { PlatformLoginDto } from './dto/platform-login.dto';

const PLATFORM_SESSION_TTL_DAYS = 1;

@Injectable()
export class PlatformAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessionTokens: SessionTokenService,
  ) {}

  async login(dto: PlatformLoginDto) {
    const operator = await this.prisma.platformOperator.findUnique({
      where: { email: dto.email.toLowerCase() },
    });

    if (!operator?.passwordHash || operator.status !== PlatformOperatorStatus.ACTIVE) {
      throw new UnauthorizedException('Invalid platform credentials.');
    }

    const passwordMatches = await this.passwords.verifyPassword(
      dto.password,
      operator.passwordHash,
    );

    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid platform credentials.');
    }

    const token = this.sessionTokens.createToken('ordra_platform');
    const tokenHash = this.sessionTokens.hashToken(token);
    const expiresAt = new Date(Date.now() + PLATFORM_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

    const session = await this.prisma.platformSession.create({
      data: {
        operatorId: operator.id,
        tokenHash,
        expiresAt,
      },
    });

    await this.recordPlatformAudit(
      operator.id,
      'PLATFORM_SESSION_CREATED',
      'PlatformSession',
      session.id,
      {
        expiresAt: expiresAt.toISOString(),
      },
    );

    return {
      accessToken: token,
      expiresAt,
      operatorId: operator.id,
      email: operator.email,
      displayName: operator.displayName,
      role: operator.role,
    };
  }

  async findActiveSessionFromAuthorizationHeader(authorizationHeader: string | undefined) {
    const token = this.sessionTokens.bearerToken(authorizationHeader, 'ordra_platform');

    if (!token) {
      return null;
    }

    return this.prisma.platformSession.findFirst({
      where: {
        tokenHash: this.sessionTokens.hashToken(token),
        revokedAt: null,
        expiresAt: { gt: new Date() },
        operator: { status: PlatformOperatorStatus.ACTIVE },
      },
      include: {
        operator: true,
      },
    });
  }

  async revokeSession(sessionId: string) {
    const session = await this.prisma.platformSession.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });

    await this.recordPlatformAudit(
      session.operatorId,
      'PLATFORM_SESSION_REVOKED',
      'PlatformSession',
      session.id,
    );

    return { revoked: true };
  }

  private recordPlatformAudit(
    operatorId: string,
    action: string,
    entityType: string,
    entityId?: string,
    metadata?: Prisma.InputJsonObject,
  ) {
    return this.prisma.platformAuditEvent.create({
      data: {
        operatorId,
        action,
        entityType,
        entityId,
        metadata: metadata ?? {},
      },
    });
  }
}
