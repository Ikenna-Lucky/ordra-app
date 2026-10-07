import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { LoginDto } from './dto/login.dto';
import { PasswordService } from './password.service';
import { SessionTokenService } from './session-token.service';

const SESSION_TTL_DAYS = 7;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
    private readonly sessionTokens: SessionTokenService,
  ) {}

  async login(dto: LoginDto) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { slug: dto.tenantSlug },
      select: { id: true, status: true, slug: true },
    });

    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new UnauthorizedException('Invalid email, password or tenant.');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
    });

    if (!user?.passwordHash) {
      throw new UnauthorizedException('Invalid email, password or tenant.');
    }

    const passwordMatches = await this.passwords.verifyPassword(dto.password, user.passwordHash);

    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid email, password or tenant.');
    }

    const membership = await this.prisma.membership.findFirst({
      where: {
        tenantId: tenant.id,
        userId: user.id,
        status: 'ACTIVE',
      },
      select: { id: true },
    });

    if (!membership) {
      throw new UnauthorizedException('Invalid email, password or tenant.');
    }

    const token = this.sessionTokens.createToken();
    const tokenHash = this.sessionTokens.hashToken(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

    const session = await this.prisma.session.create({
      data: {
        tenantId: tenant.id,
        userId: user.id,
        membershipId: membership.id,
        tokenHash,
        expiresAt,
      },
    });

    await this.audit.record(
      { tenantId: tenant.id, userId: user.id },
      {
        action: 'SESSION_CREATED',
        entityType: 'Session',
        entityId: session.id,
        metadata: { tenantSlug: tenant.slug, expiresAt: expiresAt.toISOString() },
      },
    );

    return {
      accessToken: token,
      expiresAt,
      tenantId: tenant.id,
      userId: user.id,
    };
  }

  async findActiveSessionFromAuthorizationHeader(authorizationHeader: string | undefined) {
    const token = this.sessionTokens.bearerToken(authorizationHeader);

    if (!token) {
      return null;
    }

    return this.prisma.session.findFirst({
      where: {
        tokenHash: this.sessionTokens.hashToken(token),
        revokedAt: null,
        expiresAt: { gt: new Date() },
        tenant: { status: 'ACTIVE' },
        membership: { status: 'ACTIVE' },
      },
      include: {
        user: true,
        tenant: {
          include: {
            subscriptions: {
              orderBy: { currentPeriodEnd: 'desc' },
              take: 1,
            },
          },
        },
        membership: {
          include: {
            roles: {
              include: {
                role: {
                  include: {
                    permissions: {
                      include: { permission: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  async revokeSession(sessionId: string) {
    const session = await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });

    await this.audit.record(
      { tenantId: session.tenantId, userId: session.userId },
      {
        action: 'SESSION_REVOKED',
        entityType: 'Session',
        entityId: session.id,
      },
    );

    return { revoked: true };
  }
}
