import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { tenantCurrencyPolicy } from '../common/currency-policy';
import { effectivePlanPrice } from '../common/platform-billing-pricing';
import { taxCompliancePolicy } from '../common/tax-compliance-policy';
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
            branchScopes: { include: { branch: true } },
            warehouseScopes: { include: { warehouse: true } },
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

  async getCurrentUserContext(sessionId: string) {
    const session = await this.prisma.session.findFirst({
      where: {
        id: sessionId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        tenant: { status: 'ACTIVE' },
        membership: { status: 'ACTIVE' },
      },
      select: {
        id: true,
        expiresAt: true,
        createdAt: true,
        tenantId: true,
        userId: true,
        membershipId: true,
        user: {
          select: {
            id: true,
            email: true,
            displayName: true,
          },
        },
        tenant: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            countryCode: true,
            baseCurrency: true,
            marketProfile: {
              select: {
                code: true,
                name: true,
              },
            },
            marketSettings: {
              select: {
                countryCode: true,
                baseCurrency: true,
                timezone: true,
                locale: true,
                taxLabel: true,
                supportedCurrenciesJson: true,
                enabledPaymentProvidersJson: true,
                invoiceComplianceJson: true,
                marketProfile: {
                  select: {
                    code: true,
                    name: true,
                  },
                },
              },
            },
            subscriptions: {
              orderBy: { currentPeriodEnd: 'desc' },
              take: 1,
              select: {
                id: true,
                status: true,
                currentPeriodStart: true,
                currentPeriodEnd: true,
                graceUntil: true,
                platformPlan: {
                  select: {
                    id: true,
                    code: true,
                    name: true,
                    priceMinor: true,
                    currencyCode: true,
                    marketPrices: {
                      where: { isActive: true },
                      select: {
                        priceMinor: true,
                        currencyCode: true,
                        isActive: true,
                        marketProfile: {
                          select: {
                            code: true,
                            name: true,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        membership: {
          select: {
            id: true,
            status: true,
            roles: {
              select: {
                role: {
                  select: {
                    id: true,
                    name: true,
                    description: true,
                    isSystem: true,
                    permissions: {
                      select: {
                        permission: {
                          select: {
                            key: true,
                            description: true,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            branchScopes: {
              select: {
                branch: {
                  select: {
                    id: true,
                    name: true,
                    code: true,
                    isActive: true,
                  },
                },
              },
            },
            warehouseScopes: {
              select: {
                warehouse: {
                  select: {
                    id: true,
                    branchId: true,
                    name: true,
                    code: true,
                    isActive: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!session) {
      throw new UnauthorizedException('A valid bearer session is required.');
    }

    const roles = session.membership.roles
      .map(({ role }) => ({
        id: role.id,
        name: role.name,
        description: role.description,
        isSystem: role.isSystem,
      }))
      .sort((left, right) => left.name.localeCompare(right.name));

    const permissions = this.uniqueSortedPermissions(session.membership.roles);
    const subscription = session.tenant.subscriptions[0] ?? null;

    return {
      session: {
        id: session.id,
        expiresAt: session.expiresAt,
        createdAt: session.createdAt,
      },
      user: session.user,
      tenant: {
        id: session.tenant.id,
        name: session.tenant.name,
        slug: session.tenant.slug,
        status: session.tenant.status,
        countryCode: session.tenant.countryCode,
        baseCurrency: session.tenant.baseCurrency,
        marketSettings: session.tenant.marketSettings
          ? {
              market: session.tenant.marketSettings.marketProfile,
              countryCode: session.tenant.marketSettings.countryCode,
              baseCurrency: session.tenant.marketSettings.baseCurrency,
              timezone: session.tenant.marketSettings.timezone,
              locale: session.tenant.marketSettings.locale,
              taxLabel: session.tenant.marketSettings.taxLabel,
              supportedCurrencies: this.jsonStringArray(
                session.tenant.marketSettings.supportedCurrenciesJson,
              ),
              enabledPaymentProviders: this.jsonStringArray(
                session.tenant.marketSettings.enabledPaymentProvidersJson,
              ),
              currencyPolicy: tenantCurrencyPolicy(session.tenant.marketSettings.baseCurrency),
              taxCompliancePolicy: taxCompliancePolicy(session.tenant.marketSettings),
            }
          : null,
      },
      activeBranch: null,
      membership: {
        id: session.membership.id,
        status: session.membership.status,
        roles,
        branchScopes: session.membership.branchScopes
          .map(({ branch }) => branch)
          .sort((left, right) => left.code.localeCompare(right.code)),
        warehouseScopes: session.membership.warehouseScopes
          .map(({ warehouse }) => warehouse)
          .sort((left, right) => left.code.localeCompare(right.code)),
      },
      permissions,
      subscription: subscription
        ? {
            id: subscription.id,
            status: subscription.status,
            currentPeriodStart: subscription.currentPeriodStart,
            currentPeriodEnd: subscription.currentPeriodEnd,
            graceUntil: subscription.graceUntil,
            plan: subscription.platformPlan,
            effectivePrice: effectivePlanPrice(subscription.platformPlan, {
              baseCurrency:
                session.tenant.marketSettings?.baseCurrency ?? session.tenant.baseCurrency,
              marketProfile:
                session.tenant.marketSettings?.marketProfile ??
                session.tenant.marketProfile ??
                null,
            }),
          }
        : null,
      platform: {
        isPlatformOperator: false,
        role: null,
      },
    };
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

  private uniqueSortedPermissions(
    roles: Array<{
      role: {
        permissions: Array<{
          permission: {
            key: string;
          };
        }>;
      };
    }>,
  ) {
    return Array.from(
      new Set(
        roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key)),
      ),
    ).sort();
  }

  private jsonStringArray(value: unknown) {
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
      return [];
    }

    return value;
  }
}
