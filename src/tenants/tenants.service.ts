import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  BackgroundJobStatus,
  EmailDispatchStatus,
  PlatformPlanStatus,
  Prisma,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { ORDRA_PERMISSIONS } from '../access/permissions';
import {
  DOCUMENT_SEQUENCE_DEFAULT_PREFIX,
  DOCUMENT_SEQUENCE_TYPES,
  DocumentSequenceType,
  formatDocumentReference,
} from '../common/document-sequences';
import { PasswordService } from '../auth/password.service';
import { AuditService } from '../audit/audit.service';
import { assertBaseCurrencyOnlyCurrency, tenantCurrencyPolicy } from '../common/currency-policy';
import { taxCompliancePolicy } from '../common/tax-compliance-policy';
import { INVITED_BETA_PLAN_CODE } from '../common/invited-beta-plan';
import { addStandardAccounts } from '../finance/standard-accounts';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { branchWhere, warehouseWhere } from '../tenancy/location-access';
import { CreateBranchDto } from './dto/create-branch.dto';
import { CreateWarehouseDto } from './dto/create-warehouse.dto';
import { ProvisionTenantDto } from './dto/provision-tenant.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';
import { UpdateDocumentSequenceDto } from './dto/update-document-sequence.dto';
import { UpdateTenantMarketSettingsDto } from './dto/update-tenant-market-settings.dto';
import { UpdateWarehouseDto } from './dto/update-warehouse.dto';

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
  ) {}

  async provisionTenant(
    dto: ProvisionTenantDto,
    afterProvision?: (
      tx: Prisma.TransactionClient,
      result: { tenantId: string; userId: string },
    ) => Promise<void>,
  ) {
    const adminEmail = dto.adminEmail.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email: adminEmail }, select: { id: true } })) {
      throw new ConflictException('This administrator email already belongs to an account.');
    }
    const passwordHash = await this.passwords.hashPassword(dto.adminPassword);

    const result = await this.prisma.$transaction(async (tx) => {
      for (const permission of ORDRA_PERMISSIONS) {
        await tx.permission.upsert({
          where: { key: permission.key },
          update: { description: permission.description },
          create: permission,
        });
      }

      const market = await this.resolveMarketProfile(tx, dto);

      const tenant = await tx.tenant.create({
        data: {
          name: dto.tenantName,
          slug: dto.tenantSlug,
          marketProfileId: market.id,
          countryCode: market.countryCode,
          baseCurrency: market.baseCurrency,
          marketSettings: {
            create: {
              marketProfileId: market.id,
              countryCode: market.countryCode,
              baseCurrency: market.baseCurrency,
              timezone: market.timezone,
              locale: market.locale,
              taxLabel: market.taxLabel,
              supportedCurrenciesJson: [market.baseCurrency],
              enabledPaymentProvidersJson: market.paymentProviders,
              invoiceComplianceJson: market.invoiceCompliance,
            },
          },
        },
      });

      const betaPlan = await tx.platformPlan.findUnique({
        where: { code: INVITED_BETA_PLAN_CODE },
        select: { id: true, status: true },
      });
      if (!betaPlan || betaPlan.status !== PlatformPlanStatus.ACTIVE) {
        throw new ServiceUnavailableException('Workspace provisioning is not configured.');
      }
      const periodStart = new Date();
      const periodEnd = new Date(periodStart);
      periodEnd.setUTCFullYear(periodEnd.getUTCFullYear() + 1);
      const subscription = await tx.tenantSubscription.create({
        data: {
          tenantId: tenant.id,
          platformPlanId: betaPlan.id,
          status: TenantSubscriptionStatus.ACTIVE,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
        },
      });

      await tx.documentSequence.createMany({
        data: DOCUMENT_SEQUENCE_TYPES.map((documentType) => ({
          tenantId: tenant.id,
          documentType,
          prefix: DOCUMENT_SEQUENCE_DEFAULT_PREFIX[documentType],
          padding: 6,
          nextValue: 1,
        })),
      });

      await addStandardAccounts(tx, tenant.id);

      const branch = await tx.branch.create({
        data: {
          tenantId: tenant.id,
          name: dto.branchName ?? 'Main Branch',
          code: dto.branchCode ?? 'MAIN',
        },
      });

      const warehouse = await tx.warehouse.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          name: dto.warehouseName ?? 'Main Warehouse',
          code: dto.warehouseCode ?? 'MAIN',
        },
      });

      const admin = await tx.user.create({
        data: {
          email: adminEmail,
          displayName: dto.adminDisplayName,
          passwordHash,
        },
      });

      const adminRole = await tx.role.create({
        data: {
          tenantId: tenant.id,
          name: 'Tenant Admin',
          description: 'Full tenant administrator for the first Ordra workspace.',
          isSystem: true,
          permissions: {
            create: ORDRA_PERMISSIONS.map((permission) => ({
              permission: { connect: { key: permission.key } },
            })),
          },
        },
      });

      const membership = await tx.membership.create({
        data: {
          tenantId: tenant.id,
          userId: admin.id,
          status: 'ACTIVE',
          roles: {
            create: {
              roleId: adminRole.id,
            },
          },
          branchScopes: {
            create: {
              branchId: branch.id,
            },
          },
          warehouseScopes: {
            create: {
              warehouseId: warehouse.id,
            },
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: tenant.id,
          userId: admin.id,
          action: 'TENANT_PROVISIONED',
          entityType: 'Tenant',
          entityId: tenant.id,
          metadata: {
            tenantSlug: tenant.slug,
            marketCode: market.code,
            countryCode: tenant.countryCode,
            baseCurrency: tenant.baseCurrency,
            branchCode: branch.code,
            warehouseCode: warehouse.code,
          },
        },
      });

      if (afterProvision) await afterProvision(tx, { tenantId: tenant.id, userId: admin.id });
      return { tenant, branch, warehouse, admin, adminRole, membership, subscription };
    });

    return {
      ...result,
      admin: {
        id: result.admin.id,
        email: result.admin.email,
        displayName: result.admin.displayName,
      },
    };
  }

  async getStructure(context: TenantContext) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: context.tenantId },
      include: {
        marketProfile: true,
        marketSettings: {
          include: { marketProfile: true },
        },
        branches: { where: branchWhere(context), orderBy: { code: 'asc' } },
        warehouses: { where: warehouseWhere(context), orderBy: { code: 'asc' } },
      },
    });

    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    return tenant;
  }

  async getHealthSummary(context: TenantContext) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: context.tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        marketProfile: true,
        marketSettings: true,
        countryCode: true,
        baseCurrency: true,
        createdAt: true,
      },
    });

    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    const [
      activeMembershipCount,
      disabledMembershipCount,
      branchCount,
      warehouseCount,
      failedJobCount,
      queuedJobCount,
      failedEmailDispatchCount,
      queuedExportCount,
      queuedDocumentRenderCount,
      queuedReportSnapshotCount,
    ] = await Promise.all([
      this.prisma.membership.count({
        where: { tenantId: context.tenantId, status: 'ACTIVE' },
      }),
      this.prisma.membership.count({
        where: { tenantId: context.tenantId, status: 'DISABLED' },
      }),
      this.prisma.branch.count({
        where: { tenantId: context.tenantId, isActive: true },
      }),
      this.prisma.warehouse.count({
        where: { tenantId: context.tenantId, isActive: true },
      }),
      this.prisma.backgroundJob.count({
        where: { tenantId: context.tenantId, status: BackgroundJobStatus.FAILED },
      }),
      this.prisma.backgroundJob.count({
        where: { tenantId: context.tenantId, status: BackgroundJobStatus.QUEUED },
      }),
      this.prisma.emailDispatch.count({
        where: { tenantId: context.tenantId, status: EmailDispatchStatus.FAILED },
      }),
      this.prisma.exportJob.count({
        where: { tenantId: context.tenantId, status: 'QUEUED' },
      }),
      this.prisma.documentRender.count({
        where: { tenantId: context.tenantId, status: 'QUEUED' },
      }),
      this.prisma.reportSnapshot.count({
        where: { tenantId: context.tenantId, status: 'QUEUED' },
      }),
    ]);

    // This is a tenant-admin view today; platform-wide health requires separate platform auth.
    return {
      tenant,
      users: {
        activeMembershipCount,
        disabledMembershipCount,
      },
      structure: {
        branchCount,
        warehouseCount,
      },
      jobs: {
        failedJobCount,
        queuedJobCount,
      },
      communication: {
        failedEmailDispatchCount,
      },
      queuedWork: {
        queuedExportCount,
        queuedDocumentRenderCount,
        queuedReportSnapshotCount,
      },
    };
  }

  async getMarketSettings(context: TenantContext) {
    const settings = await this.prisma.tenantMarketSettings.findUnique({
      where: { tenantId: context.tenantId },
      include: { marketProfile: true },
    });

    if (!settings) {
      return this.createMissingMarketSettings(context);
    }

    return this.marketSettingsResponse(settings);
  }

  async listMarketProfiles() {
    const profiles = await this.prisma.marketProfile.findMany({
      where: { isActive: true, defaultCurrency: 'USD' },
      orderBy: { name: 'asc' },
      select: {
        code: true,
        name: true,
        countryCode: true,
        defaultCurrency: true,
        defaultTimezone: true,
        defaultLocale: true,
        taxLabel: true,
        paymentProvidersJson: true,
      },
    });

    return profiles.map((profile) => ({
      code: profile.code,
      name: profile.name,
      countryCode: profile.countryCode,
      defaultCurrency: profile.defaultCurrency,
      defaultTimezone: profile.defaultTimezone,
      defaultLocale: profile.defaultLocale,
      taxLabel: profile.taxLabel,
      paymentProviders: this.normalizedProviderCodes(
        this.jsonStringArray(profile.paymentProvidersJson),
      ),
    }));
  }

  async listDocumentSequences(context: TenantContext) {
    const rows = await this.prisma.documentSequence.findMany({
      where: { tenantId: context.tenantId },
    });
    return DOCUMENT_SEQUENCE_TYPES.map((documentType) => {
      const row = rows.find((item) => item.documentType === documentType);
      const prefix = row?.prefix ?? DOCUMENT_SEQUENCE_DEFAULT_PREFIX[documentType];
      const padding = row?.padding ?? 6;
      const nextValue = row?.nextValue ?? 1;
      return {
        documentType,
        prefix,
        padding,
        nextValue,
        nextReference: formatDocumentReference(prefix, padding, nextValue),
      };
    });
  }

  async updateDocumentSequence(
    context: TenantContext,
    documentType: string,
    dto: UpdateDocumentSequenceDto,
  ) {
    if (!DOCUMENT_SEQUENCE_TYPES.includes(documentType as DocumentSequenceType)) {
      throw new BadRequestException('Unsupported document sequence type.');
    }
    const kind = documentType as DocumentSequenceType;
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.documentSequence.upsert({
          where: { tenantId_documentType: { tenantId: context.tenantId, documentType: kind } },
          create: {
            tenantId: context.tenantId,
            documentType: kind,
            prefix: DOCUMENT_SEQUENCE_DEFAULT_PREFIX[kind],
          },
          update: {},
        });
        if (dto.nextValue !== undefined && dto.nextValue < current.nextValue) {
          throw new BadRequestException('The next number cannot be reduced.');
        }
        const updated = await tx.documentSequence.update({
          where: { tenantId_documentType: { tenantId: context.tenantId, documentType: kind } },
          data: {
            prefix: dto.prefix ?? current.prefix,
            padding: dto.padding ?? current.padding,
            ...(dto.nextValue !== undefined ? { nextValue: dto.nextValue } : {}),
          },
        });
        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'DOCUMENT_SEQUENCE_UPDATED',
            entityType: 'DocumentSequence',
            entityId: kind,
            metadata: {
              documentType: kind,
              before: {
                prefix: current.prefix,
                padding: current.padding,
                nextValue: current.nextValue,
              },
              after: {
                prefix: updated.prefix,
                padding: updated.padding,
                nextValue: updated.nextValue,
              },
            },
          },
        });
        return {
          documentType: kind,
          prefix: updated.prefix,
          padding: updated.padding,
          nextValue: updated.nextValue,
          nextReference: formatDocumentReference(
            updated.prefix,
            updated.padding,
            updated.nextValue,
          ),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async updateMarketSettings(context: TenantContext, dto: UpdateTenantMarketSettingsDto) {
    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.tenantMarketSettings.findUnique({
        where: { tenantId: context.tenantId },
        include: { marketProfile: true },
      });

      const tenant = await tx.tenant.findUnique({
        where: { id: context.tenantId },
        include: { marketProfile: true },
      });

      if (!tenant) {
        throw new NotFoundException('Tenant not found.');
      }

      const market = dto.marketCode
        ? await this.resolveMarketProfileByCode(tx, dto.marketCode)
        : (tenant.marketProfile ??
          current?.marketProfile ??
          (await this.resolveMarketProfileByCode(tx, tenant.countryCode)));

      const currentMarketCode =
        tenant.marketProfile?.code ?? current?.marketProfile?.code ?? tenant.countryCode;
      const switchingMarket = market.code !== currentMarketCode;

      const enabledPaymentProviders = this.normalizedProviderCodes(
        dto.enabledPaymentProviders ??
          (switchingMarket ? null : this.jsonStringArray(current?.enabledPaymentProvidersJson)) ??
          this.jsonStringArray(market.paymentProvidersJson),
      );
      const marketSupportedCurrencies = this.normalizedCurrencyCodes(
        this.jsonStringArray(market.supportedCurrenciesJson),
      );
      const marketPaymentProviders = this.normalizedProviderCodes(
        this.jsonStringArray(market.paymentProvidersJson),
      );
      const requestedBaseCurrency =
        dto.baseCurrency ??
        (dto.marketCode
          ? market.defaultCurrency
          : (current?.baseCurrency ?? market.defaultCurrency));
      const baseCurrency = assertBaseCurrencyOnlyCurrency(
        requestedBaseCurrency,
        market.defaultCurrency,
      );
      const tenantSupportedCurrencies = dto.supportedCurrencyCodes
        ? this.normalizedCurrencyCodes(dto.supportedCurrencyCodes)
        : [baseCurrency];

      this.assertAllowedSubset(
        tenantSupportedCurrencies,
        marketSupportedCurrencies,
        'Supported currency is not available for this market.',
      );
      this.assertAllowedSubset(
        enabledPaymentProviders,
        marketPaymentProviders,
        'Payment provider is not available for this market.',
      );

      if (tenantSupportedCurrencies.length !== 1 || tenantSupportedCurrencies[0] !== baseCurrency) {
        throw new BadRequestException('This tenant can only enable its base currency for now.');
      }

      const nextCountryCode =
        dto.countryCode ??
        (switchingMarket ? market.countryCode : (current?.countryCode ?? market.countryCode));
      if (
        switchingMarket ||
        baseCurrency !== tenant.baseCurrency ||
        nextCountryCode !== tenant.countryCode
      ) {
        const recordCounts = await Promise.all([
          tx.product.count({ where: { tenantId: context.tenantId } }),
          tx.priceList.count({ where: { tenantId: context.tenantId } }),
          tx.taxCode.count({ where: { tenantId: context.tenantId } }),
          tx.accountingPeriod.count({ where: { tenantId: context.tenantId } }),
          tx.stockBalance.count({ where: { tenantId: context.tenantId } }),
          tx.salesOrder.count({ where: { tenantId: context.tenantId } }),
          tx.purchaseOrder.count({ where: { tenantId: context.tenantId } }),
          tx.invoice.count({ where: { tenantId: context.tenantId } }),
          tx.supplierBill.count({ where: { tenantId: context.tenantId } }),
          tx.journal.count({ where: { tenantId: context.tenantId } }),
          tx.bankAccount.count({ where: { tenantId: context.tenantId } }),
        ]);
        if (recordCounts.some((count) => count > 0)) {
          throw new BadRequestException(
            'Market, country and base currency cannot be changed after operational records exist. Use a controlled data migration instead.',
          );
        }
      }

      const updated = await tx.tenantMarketSettings.upsert({
        where: { tenantId: context.tenantId },
        update: {
          marketProfileId: market.id,
          countryCode: nextCountryCode,
          baseCurrency,
          timezone:
            dto.timezone ??
            (switchingMarket
              ? market.defaultTimezone
              : (current?.timezone ?? market.defaultTimezone)),
          locale:
            dto.locale ??
            (switchingMarket ? market.defaultLocale : (current?.locale ?? market.defaultLocale)),
          taxLabel:
            dto.taxLabel ??
            (switchingMarket ? market.taxLabel : (current?.taxLabel ?? market.taxLabel)),
          supportedCurrenciesJson: tenantSupportedCurrencies,
          enabledPaymentProvidersJson: enabledPaymentProviders,
          invoiceComplianceJson:
            this.inputJsonObject(dto.invoiceCompliance) ??
            this.jsonObject(
              switchingMarket ? market.invoiceComplianceJson : current?.invoiceComplianceJson,
            ),
        },
        create: {
          tenantId: context.tenantId,
          marketProfileId: market.id,
          countryCode: nextCountryCode,
          baseCurrency,
          timezone: dto.timezone ?? market.defaultTimezone,
          locale: dto.locale ?? market.defaultLocale,
          taxLabel: dto.taxLabel ?? market.taxLabel,
          supportedCurrenciesJson: tenantSupportedCurrencies,
          enabledPaymentProvidersJson: enabledPaymentProviders,
          invoiceComplianceJson:
            this.inputJsonObject(dto.invoiceCompliance) ??
            this.jsonObject(market.invoiceComplianceJson),
        },
        include: { marketProfile: true },
      });

      await tx.tenant.update({
        where: { id: context.tenantId },
        data: {
          marketProfileId: market.id,
          countryCode: updated.countryCode,
          baseCurrency: updated.baseCurrency,
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'TENANT_MARKET_SETTINGS_UPDATED',
          entityType: 'TenantMarketSettings',
          entityId: updated.id,
          metadata: {
            marketCode: market.code,
            countryCode: updated.countryCode,
            baseCurrency: updated.baseCurrency,
            timezone: updated.timezone,
            locale: updated.locale,
            enabledPaymentProviders,
          },
        },
      });

      return updated;
    });

    return this.marketSettingsResponse(result);
  }

  private async resolveMarketProfile(tx: Prisma.TransactionClient, dto: ProvisionTenantDto) {
    const marketCode = (dto.marketCode ?? dto.countryCode ?? 'US').toUpperCase();
    const marketProfile = await this.resolveMarketProfileByCode(tx, marketCode);
    const supportedCurrencies = this.normalizedCurrencyCodes(
      this.jsonStringArray(marketProfile.supportedCurrenciesJson),
    );
    const baseCurrency = assertBaseCurrencyOnlyCurrency(
      dto.baseCurrency ?? marketProfile.defaultCurrency,
      marketProfile.defaultCurrency,
    );

    if (!supportedCurrencies.includes(baseCurrency)) {
      throw new BadRequestException(
        'Base currency must be one of the selected market supported currencies.',
      );
    }

    return {
      id: marketProfile.id,
      code: marketProfile.code,
      countryCode: dto.countryCode ?? marketProfile.countryCode,
      baseCurrency,
      timezone: marketProfile.defaultTimezone,
      locale: marketProfile.defaultLocale,
      taxLabel: marketProfile.taxLabel,
      supportedCurrencies,
      paymentProviders: this.normalizedProviderCodes(
        this.jsonStringArray(marketProfile.paymentProvidersJson),
      ),
      invoiceCompliance: this.jsonObject(marketProfile.invoiceComplianceJson),
    };
  }

  private async resolveMarketProfileByCode(tx: Prisma.TransactionClient, marketCode: string) {
    const marketProfile = await tx.marketProfile.findUnique({
      where: { code: marketCode.toUpperCase() },
    });

    if (!marketProfile || !marketProfile.isActive) {
      throw new NotFoundException('Active market profile not found.');
    }

    assertBaseCurrencyOnlyCurrency(marketProfile.defaultCurrency, 'USD');

    return marketProfile;
  }

  private async createMissingMarketSettings(context: TenantContext) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: context.tenantId },
      include: { marketProfile: true },
    });

    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    const marketProfile =
      tenant.marketProfile ??
      (await this.prisma.marketProfile.findUnique({ where: { code: tenant.countryCode } }));

    const settings = await this.prisma.tenantMarketSettings.create({
      data: {
        tenantId: tenant.id,
        marketProfileId: marketProfile?.id,
        countryCode: tenant.countryCode,
        baseCurrency: tenant.baseCurrency,
        timezone: marketProfile?.defaultTimezone ?? 'Africa/Lagos',
        locale: marketProfile?.defaultLocale ?? 'en-NG',
        taxLabel: marketProfile?.taxLabel,
        supportedCurrenciesJson: [tenant.baseCurrency],
        enabledPaymentProvidersJson:
          this.jsonStringArray(marketProfile?.paymentProvidersJson) ?? [],
        invoiceComplianceJson: marketProfile?.invoiceComplianceJson ?? {},
      },
      include: { marketProfile: true },
    });

    return this.marketSettingsResponse(settings);
  }

  private marketSettingsResponse(settings: {
    id: string;
    tenantId: string;
    marketProfileId: string | null;
    countryCode: string;
    baseCurrency: string;
    timezone: string;
    locale: string;
    taxLabel: string | null;
    supportedCurrenciesJson: Prisma.JsonValue;
    enabledPaymentProvidersJson: Prisma.JsonValue;
    invoiceComplianceJson: Prisma.JsonValue;
    createdAt: Date;
    updatedAt: Date;
    marketProfile?: { code: string; name: string } | null;
  }) {
    return {
      id: settings.id,
      tenantId: settings.tenantId,
      market: settings.marketProfile
        ? {
            id: settings.marketProfileId,
            code: settings.marketProfile.code,
            name: settings.marketProfile.name,
          }
        : null,
      countryCode: settings.countryCode,
      baseCurrency: settings.baseCurrency,
      timezone: settings.timezone,
      locale: settings.locale,
      taxLabel: settings.taxLabel,
      supportedCurrencies: this.jsonStringArray(settings.supportedCurrenciesJson) ?? [],
      enabledPaymentProviders: this.jsonStringArray(settings.enabledPaymentProvidersJson) ?? [],
      currencyPolicy: tenantCurrencyPolicy(settings.baseCurrency),
      taxCompliancePolicy: taxCompliancePolicy(settings),
      invoiceCompliance: settings.invoiceComplianceJson,
      createdAt: settings.createdAt,
      updatedAt: settings.updatedAt,
    };
  }

  private jsonStringArray(value: Prisma.JsonValue | undefined): string[] | null {
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
      return null;
    }

    return value;
  }

  private jsonObject(value: Prisma.JsonValue | undefined): Prisma.InputJsonObject {
    if (!value || Array.isArray(value) || typeof value !== 'object') {
      return {};
    }

    return value;
  }

  private inputJsonObject(
    value: Record<string, unknown> | undefined,
  ): Prisma.InputJsonObject | undefined {
    if (!value) {
      return undefined;
    }

    return value as Prisma.InputJsonObject;
  }

  private normalizedCurrencyCodes(values: string[] | null): string[] {
    const normalized = this.uniqueUppercase(values ?? []);

    if (normalized.length === 0 || normalized.some((value) => !/^[A-Z]{3}$/.test(value))) {
      throw new BadRequestException('Currency codes must be ISO-style three-letter codes.');
    }

    return normalized;
  }

  private normalizedProviderCodes(values: string[] | null): string[] {
    return this.uniqueUppercase(values ?? []);
  }

  private uniqueUppercase(values: string[]) {
    return Array.from(new Set(values.map((value) => value.trim().toUpperCase()).filter(Boolean)));
  }

  private assertAllowedSubset(values: string[], allowedValues: string[], message: string) {
    const allowed = new Set(allowedValues);

    if (values.some((value) => !allowed.has(value))) {
      throw new BadRequestException(message);
    }
  }

  async createBranch(context: TenantContext, dto: CreateBranchDto) {
    const branch = await this.prisma.branch.create({
      data: {
        tenantId: context.tenantId,
        name: dto.name,
        code: dto.code,
      },
    });

    await this.audit.record(context, {
      action: 'BRANCH_CREATED',
      entityType: 'Branch',
      entityId: branch.id,
      metadata: { code: branch.code, name: branch.name },
    });

    return branch;
  }

  async updateBranch(context: TenantContext, branchId: string, dto: UpdateBranchDto) {
    await this.assertBranch(context, branchId);

    const branch = await this.prisma.branch.update({
      where: { id: branchId },
      data: {
        code: dto.code?.toUpperCase(),
        name: dto.name,
      },
    });

    await this.audit.record(context, {
      action: 'BRANCH_UPDATED',
      entityType: 'Branch',
      entityId: branch.id,
      metadata: { code: branch.code, name: branch.name },
    });

    return branch;
  }

  async deactivateBranch(context: TenantContext, branchId: string) {
    await this.assertBranch(context, branchId);

    const activeWarehouses = await this.prisma.warehouse.count({
      where: { tenantId: context.tenantId, branchId, isActive: true },
    });

    if (activeWarehouses > 0) {
      throw new BadRequestException(
        'Deactivate or reassign active warehouses before deactivating this branch.',
      );
    }

    const branch = await this.prisma.branch.update({
      where: { id: branchId },
      data: { isActive: false },
    });

    await this.audit.record(context, {
      action: 'BRANCH_DEACTIVATED',
      entityType: 'Branch',
      entityId: branch.id,
      metadata: { code: branch.code, name: branch.name },
    });

    return branch;
  }

  async createWarehouse(context: TenantContext, dto: CreateWarehouseDto) {
    if (dto.branchId) {
      const branch = await this.prisma.branch.findFirst({
        where: { id: dto.branchId, tenantId: context.tenantId },
      });

      if (!branch) {
        throw new NotFoundException('Branch not found for this tenant.');
      }
    }

    const warehouse = await this.prisma.warehouse.create({
      data: {
        tenantId: context.tenantId,
        branchId: dto.branchId,
        name: dto.name,
        code: dto.code,
      },
    });

    await this.audit.record(context, {
      action: 'WAREHOUSE_CREATED',
      entityType: 'Warehouse',
      entityId: warehouse.id,
      metadata: { code: warehouse.code, name: warehouse.name },
    });

    return warehouse;
  }

  async updateWarehouse(context: TenantContext, warehouseId: string, dto: UpdateWarehouseDto) {
    await this.assertWarehouse(context, warehouseId);

    if (dto.branchId) {
      await this.assertBranch(context, dto.branchId);
    }

    const warehouse = await this.prisma.warehouse.update({
      where: { id: warehouseId },
      data: {
        branchId: dto.branchId,
        code: dto.code?.toUpperCase(),
        name: dto.name,
      },
    });

    await this.audit.record(context, {
      action: 'WAREHOUSE_UPDATED',
      entityType: 'Warehouse',
      entityId: warehouse.id,
      metadata: { code: warehouse.code, name: warehouse.name, branchId: warehouse.branchId },
    });

    return warehouse;
  }

  async deactivateWarehouse(context: TenantContext, warehouseId: string) {
    await this.assertWarehouse(context, warehouseId);

    const warehouse = await this.prisma.warehouse.update({
      where: { id: warehouseId },
      data: { isActive: false },
    });

    await this.audit.record(context, {
      action: 'WAREHOUSE_DEACTIVATED',
      entityType: 'Warehouse',
      entityId: warehouse.id,
      metadata: { code: warehouse.code, name: warehouse.name },
    });

    return warehouse;
  }

  private async assertBranch(context: TenantContext, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId: context.tenantId },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found for this tenant.');
    }
  }

  private async assertWarehouse(context: TenantContext, warehouseId: string) {
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: warehouseId, tenantId: context.tenantId },
    });

    if (!warehouse) {
      throw new NotFoundException('Warehouse not found for this tenant.');
    }
  }
}
