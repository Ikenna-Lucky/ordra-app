import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AccountingPeriodStatus,
  BackgroundJobStatus,
  BackgroundJobType,
  DocumentRenderEntityType,
  SavedReportKey,
  ExportJobStatus,
  ExportType,
  InvoiceStatus,
  JournalStatus,
  MembershipStatus,
  PartnerType,
  PlatformInvoiceStatus,
  Prisma,
  ProductType,
  PurchaseOrderStatus,
  SalesOrderStatus,
  SupportAccessGrantStatus,
  SupplierBillStatus,
  TenantRetentionSubject,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { startOfDay } from '../common/accounting-date';
import { POSTING_ACCOUNT_REQUIREMENTS } from '../finance/posting-account-requirements';
import { paginatedResponse, paginationFromQuery } from '../common/pagination';
import { effectivePlanPrice } from '../common/platform-billing-pricing';
import { assertBaseCurrencyOnlyCurrency } from '../common/currency-policy';
import { PrismaService } from '../database/prisma.service';
import { PlatformCheckoutGatewayService } from '../payment-gateways/platform-checkout-gateway.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { BackgroundJobQueryDto } from './dto/background-job-query.dto';
import { CreateSupportAccessGrantDto } from './dto/create-support-access-grant.dto';
import { RequestTenantExportDto } from './dto/request-tenant-export.dto';
import { RevokeSupportAccessGrantDto } from './dto/revoke-support-access-grant.dto';
import { UpsertRetentionPolicyDto } from './dto/upsert-retention-policy.dto';
import { visibleReportWhere } from '../reports/report-access';
import { currentPermissions } from '../access/current-permissions';
import { documentPermission } from '../document-renders/document-access';
import { reportPermissions } from '../reports/report-permissions';

// Accounts every business needs before it can post.
const requiredRoles = POSTING_ACCOUNT_REQUIREMENTS.filter((item) => !item.conditional).map(
  (item) => item.role,
);

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly checkoutGateway: PlatformCheckoutGatewayService,
  ) {}

  async getUsageSummary(context: TenantContext) {
    const tenantWhere = { tenantId: context.tenantId };
    const activeWhere = { ...tenantWhere, isActive: true };

    const [
      activeMemberships,
      invitedMemberships,
      disabledMemberships,
      activeBranches,
      activeWarehouses,
      stockedProducts,
      serviceProducts,
      activeCustomers,
      activeSuppliers,
      stockBalanceRows,
      stockBalanceProducts,
      openSalesOrders,
      openPurchaseOrders,
      draftInvoices,
      postedInvoices,
      draftSupplierBills,
      postedSupplierBills,
      openAccountingPeriods,
      lockedAccountingPeriods,
      postedJournals,
      backgroundJobsByStatus,
      exportJobs,
      documentRenders,
      emailDispatches,
      reportSnapshots,
      storedFiles,
      storedFileSize,
      connectedAccounts,
      currentPeriods,
    ] = await Promise.all([
      this.prisma.membership.count({
        where: { ...tenantWhere, status: MembershipStatus.ACTIVE },
      }),
      this.prisma.membership.count({
        where: { ...tenantWhere, status: MembershipStatus.INVITED },
      }),
      this.prisma.membership.count({
        where: { ...tenantWhere, status: MembershipStatus.DISABLED },
      }),
      this.prisma.branch.count({ where: activeWhere }),
      this.prisma.warehouse.count({ where: activeWhere }),
      this.prisma.product.count({
        where: { ...activeWhere, productType: ProductType.STOCKED },
      }),
      this.prisma.product.count({
        where: { ...activeWhere, productType: ProductType.SERVICE },
      }),
      this.prisma.partner.count({
        where: {
          ...activeWhere,
          partnerType: { in: [PartnerType.CUSTOMER, PartnerType.BOTH] },
        },
      }),
      this.prisma.partner.count({
        where: {
          ...activeWhere,
          partnerType: { in: [PartnerType.SUPPLIER, PartnerType.BOTH] },
        },
      }),
      this.prisma.stockBalance.count({ where: tenantWhere }),
      this.prisma.stockBalance.groupBy({
        by: ['productId'],
        where: tenantWhere,
        _count: { productId: true },
      }),
      this.prisma.salesOrder.count({
        where: {
          ...tenantWhere,
          status: {
            in: [
              SalesOrderStatus.DRAFT,
              SalesOrderStatus.AWAITING_APPROVAL,
              SalesOrderStatus.APPROVED,
              SalesOrderStatus.PARTIALLY_FULFILLED,
            ],
          },
        },
      }),
      this.prisma.purchaseOrder.count({
        where: {
          ...tenantWhere,
          status: {
            in: [
              PurchaseOrderStatus.DRAFT,
              PurchaseOrderStatus.AWAITING_APPROVAL,
              PurchaseOrderStatus.APPROVED,
              PurchaseOrderStatus.PARTIALLY_RECEIVED,
            ],
          },
        },
      }),
      this.prisma.invoice.count({ where: { ...tenantWhere, status: InvoiceStatus.DRAFT } }),
      this.prisma.invoice.count({ where: { ...tenantWhere, status: InvoiceStatus.POSTED } }),
      this.prisma.supplierBill.count({
        where: { ...tenantWhere, status: SupplierBillStatus.DRAFT },
      }),
      this.prisma.supplierBill.count({
        where: { ...tenantWhere, status: SupplierBillStatus.POSTED },
      }),
      this.prisma.accountingPeriod.count({
        where: { ...tenantWhere, status: AccountingPeriodStatus.OPEN },
      }),
      this.prisma.accountingPeriod.count({
        where: { ...tenantWhere, status: AccountingPeriodStatus.LOCKED },
      }),
      this.prisma.journal.count({ where: { ...tenantWhere, status: JournalStatus.POSTED } }),
      this.prisma.backgroundJob.groupBy({
        by: ['status'],
        where: tenantWhere,
        _count: { status: true },
      }),
      this.prisma.exportJob.count({ where: tenantWhere }),
      this.prisma.documentRender.count({ where: tenantWhere }),
      this.prisma.emailDispatch.count({ where: tenantWhere }),
      this.prisma.reportSnapshot.count({ where: tenantWhere }),
      this.prisma.storedFile.count({ where: tenantWhere }),
      this.prisma.storedFile.aggregate({
        where: tenantWhere,
        _sum: { sizeBytes: true },
      }),
      this.prisma.financePostingAccountMapping.count({
        where: { ...tenantWhere, role: { in: requiredRoles } },
      }),
      this.prisma.accountingPeriod.count({
        where: {
          ...tenantWhere,
          status: { in: [AccountingPeriodStatus.OPEN, AccountingPeriodStatus.REOPENED] },
          periodStart: { lte: new Date() },
          periodEnd: { gte: startOfDay(new Date()) },
        },
      }),
    ]);

    return {
      tenantId: context.tenantId,
      generatedAt: new Date().toISOString(),
      users: {
        activeMemberships,
        invitedMemberships,
        disabledMemberships,
      },
      structure: {
        activeBranches,
        activeWarehouses,
      },
      masterData: {
        stockedProducts,
        serviceProducts,
        activeCustomers,
        activeSuppliers,
      },
      inventory: {
        stockBalanceRows,
        productsWithStockBalances: stockBalanceProducts.length,
      },
      operations: {
        openSalesOrders,
        openPurchaseOrders,
        draftInvoices,
        postedInvoices,
        draftSupplierBills,
        postedSupplierBills,
      },
      finance: {
        openAccountingPeriods,
        lockedAccountingPeriods,
        postedJournals,
        accountsReady: connectedAccounts === requiredRoles.length,
        currentPeriodOpen: currentPeriods > 0,
      },
      workload: {
        backgroundJobs: this.backgroundJobStatusCounts(backgroundJobsByStatus),
        exportJobs,
        documentRenders,
        emailDispatches,
        reportSnapshots,
      },
      storage: {
        storedFiles,
        storedFileSizeBytes: storedFileSize._sum.sizeBytes ?? 0,
      },
    };
  }

  async listBackgroundJobs(context: TenantContext, query: BackgroundJobQueryDto) {
    const where = {
      tenantId: context.tenantId,
      ...(await this.jobSourceWhere(context)),
      ...(query.status ? { status: query.status } : {}),
      ...(query.jobType ? { jobType: query.jobType } : {}),
    };
    const pagination = paginationFromQuery(query);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.backgroundJob.findMany({
        where,
        include: this.backgroundJobInclude(),
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.backgroundJob.count({ where }),
    ]);

    return paginatedResponse(items, pagination, total);
  }

  async getBackgroundJob(context: TenantContext, jobId: string) {
    const job = await this.prisma.backgroundJob.findFirst({
      where: {
        id: jobId,
        tenantId: context.tenantId,
        ...(await this.jobSourceWhere(context)),
      },
      include: this.backgroundJobInclude(),
    });

    if (!job) {
      throw new NotFoundException('Background job not found for this tenant.');
    }

    return job;
  }

  async getCurrentSubscription(context: TenantContext) {
    const subscription = await this.prisma.tenantSubscription.findFirst({
      where: { tenantId: context.tenantId },
      include: this.subscriptionInclude(),
      orderBy: { currentPeriodEnd: 'desc' },
    });

    if (!subscription) {
      throw new NotFoundException('Tenant subscription not found.');
    }

    return {
      ...subscription,
      effectivePrice: effectivePlanPrice(
        subscription.platformPlan,
        this.tenantMarket(subscription),
      ),
    };
  }

  listPlatformInvoices(context: TenantContext) {
    return this.prisma.platformSubscriptionInvoice.findMany({
      where: { tenantId: context.tenantId },
      orderBy: [{ dueDate: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async initializePlatformInvoicePayment(context: TenantContext, invoiceId: string) {
    const invoice = await this.prisma.platformSubscriptionInvoice.findFirst({
      where: {
        id: invoiceId,
        tenantId: context.tenantId,
      },
      include: {
        tenant: {
          select: {
            id: true,
            name: true,
            slug: true,
            marketProfile: {
              select: {
                code: true,
                paymentProvidersJson: true,
              },
            },
            marketSettings: {
              select: {
                enabledPaymentProvidersJson: true,
                marketProfile: {
                  select: {
                    code: true,
                    paymentProvidersJson: true,
                  },
                },
              },
            },
            memberships: {
              where: {
                id: context.membershipId,
              },
              include: {
                user: { select: { email: true, displayName: true } },
              },
              take: 1,
            },
          },
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException('Platform subscription invoice not found for this tenant.');
    }

    assertBaseCurrencyOnlyCurrency(invoice.currencyCode, 'USD');

    if (invoice.status === PlatformInvoiceStatus.CONFIRMED_PAID) {
      throw new BadRequestException('Platform subscription invoice is already paid.');
    }

    if (invoice.status === PlatformInvoiceStatus.CANCELLED) {
      throw new BadRequestException('Platform subscription invoice is cancelled.');
    }

    if (invoice.paymentProvider && invoice.paymentCheckoutUrl && invoice.providerAccessCode) {
      return {
        provider: invoice.paymentProvider,
        authorizationUrl: invoice.paymentCheckoutUrl,
        accessCode: invoice.providerAccessCode,
        reference: invoice.providerReference ?? invoice.reference,
      };
    }

    if (!context.membershipId) {
      throw new BadRequestException('Authenticated membership context is required.');
    }

    const payerEmail = invoice.tenant.memberships[0]?.user.email;

    if (!payerEmail) {
      throw new BadRequestException('A billing contact email is required to start payment.');
    }

    const checkout = await this.checkoutGateway.initializeCheckout({
      email: payerEmail,
      amountMinor: invoice.amountMinor,
      currencyCode: invoice.currencyCode,
      reference: invoice.reference,
      marketCode:
        invoice.tenant.marketSettings?.marketProfile?.code ??
        invoice.tenant.marketProfile?.code ??
        null,
      enabledPaymentProviders:
        this.jsonStringArray(invoice.tenant.marketSettings?.enabledPaymentProvidersJson) ??
        this.jsonStringArray(invoice.tenant.marketSettings?.marketProfile?.paymentProvidersJson) ??
        this.jsonStringArray(invoice.tenant.marketProfile?.paymentProvidersJson) ??
        [],
      metadata: {
        tenantId: invoice.tenantId,
        tenantSlug: invoice.tenant.slug,
        tenantName: invoice.tenant.name,
        invoiceId: invoice.id,
        invoiceReference: invoice.reference,
        initiatedByUserId: context.userId,
      },
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.platformSubscriptionInvoice.update({
        where: { id: invoice.id },
        data: {
          paymentProvider: checkout.provider,
          providerReference: checkout.reference,
          providerAccessCode: checkout.accessCode,
          paymentCheckoutUrl: checkout.authorizationUrl,
          paymentInitiatedAt: new Date(),
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'PLATFORM_SUBSCRIPTION_PAYMENT_LINK_CREATED',
          entityType: 'PlatformSubscriptionInvoice',
          entityId: invoice.id,
          metadata: {
            provider: checkout.provider,
            reference: checkout.reference,
            amountMinor: invoice.amountMinor,
            currencyCode: invoice.currencyCode,
          },
        },
      });
    });

    return checkout;
  }

  async verifyPlatformInvoicePayment(context: TenantContext, invoiceId: string) {
    const invoice = await this.prisma.platformSubscriptionInvoice.findFirst({
      where: {
        id: invoiceId,
        tenantId: context.tenantId,
      },
    });

    if (!invoice) {
      throw new NotFoundException('Platform subscription invoice not found for this tenant.');
    }

    if (invoice.status === PlatformInvoiceStatus.CANCELLED) {
      throw new BadRequestException('Platform subscription invoice is cancelled.');
    }

    const provider = invoice.paymentProvider ?? this.checkoutGateway.currentProvider();
    const reference = invoice.providerReference ?? invoice.reference;
    const verification = await this.checkoutGateway.verifyTransaction(provider, reference);

    if (
      verification.reference !== reference ||
      verification.amountMinor !== invoice.amountMinor ||
      verification.currencyCode !== invoice.currencyCode
    ) {
      throw new BadRequestException('Payment verification does not match the invoice.');
    }

    if (verification.status !== 'success' && verification.status !== 'paid') {
      await this.recordPaymentVerificationAudit(context, invoice.id, {
        provider: verification.provider,
        reference,
        status: verification.status,
        gatewayResponse: verification.gatewayResponse,
        matched: true,
        confirmed: false,
      });

      return {
        verified: true,
        confirmed: false,
        status: verification.status,
        gatewayResponse: verification.gatewayResponse,
      };
    }

    if (invoice.status === PlatformInvoiceStatus.CONFIRMED_PAID) {
      return {
        verified: true,
        confirmed: true,
        alreadyConfirmed: true,
        status: verification.status,
      };
    }

    const paidAt = verification.paidAt ?? new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.platformSubscriptionInvoice.update({
        where: { id: invoice.id },
        data: {
          status: PlatformInvoiceStatus.CONFIRMED_PAID,
          confirmedPaidAt: paidAt,
          paymentProvider: verification.provider,
          providerReference: verification.reference,
          providerConfirmedAt: paidAt,
        },
      });

      await this.activateCurrentSubscription(tx, invoice.tenantId);

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'PLATFORM_SUBSCRIPTION_PAYMENT_VERIFIED',
          entityType: 'PlatformSubscriptionInvoice',
          entityId: invoice.id,
          metadata: {
            provider: verification.provider,
            reference: verification.reference,
            amountMinor: verification.amountMinor,
            currencyCode: verification.currencyCode,
            gatewayResponse: verification.gatewayResponse,
          },
        },
      });

      await tx.platformAuditEvent.create({
        data: {
          action: `PLATFORM_SUBSCRIPTION_INVOICE_CONFIRMED_BY_${verification.provider}_VERIFY`,
          entityType: 'PlatformSubscriptionInvoice',
          entityId: invoice.id,
          metadata: {
            tenantId: invoice.tenantId,
            provider: verification.provider,
            reference: verification.reference,
            amountMinor: verification.amountMinor,
            currencyCode: verification.currencyCode,
            gatewayResponse: verification.gatewayResponse,
          },
        },
      });
    });

    return {
      verified: true,
      confirmed: true,
      status: verification.status,
    };
  }

  private async activateCurrentSubscription(tx: Prisma.TransactionClient, tenantId: string) {
    const subscription = await tx.tenantSubscription.findFirst({
      where: { tenantId },
      orderBy: { currentPeriodEnd: 'desc' },
    });

    if (
      !subscription ||
      subscription.status === TenantSubscriptionStatus.ACTIVE ||
      subscription.status === TenantSubscriptionStatus.CANCELLED
    ) {
      return;
    }

    await tx.tenantSubscription.update({
      where: { id: subscription.id },
      data: {
        status: TenantSubscriptionStatus.ACTIVE,
        graceUntil: null,
      },
    });
  }

  private async recordPaymentVerificationAudit(
    context: TenantContext,
    invoiceId: string,
    metadata: Prisma.InputJsonObject,
  ) {
    await this.prisma.auditEvent.create({
      data: {
        tenantId: context.tenantId,
        userId: context.userId,
        action: 'PLATFORM_SUBSCRIPTION_PAYMENT_VERIFICATION_CHECKED',
        entityType: 'PlatformSubscriptionInvoice',
        entityId: invoiceId,
        metadata,
      },
    });
  }

  requestTenantExport(context: TenantContext, dto: RequestTenantExportDto) {
    if (dto.includeFiles === true) {
      throw new BadRequestException(
        'Stored file contents are not supported by tenant business-record exports.',
      );
    }
    if (dto.scope && Object.keys(dto.scope).length > 0) {
      throw new BadRequestException(
        'Custom export scopes are not supported. Request all business records.',
      );
    }
    const reason = dto.reason?.trim() || undefined;
    const scopeJson = this.sanitizeJson({});
    const includeFiles = false;

    return this.prisma.$transaction(async (tx) => {
      // The worker must still enforce tenant scope when it materializes this queued export.
      const backgroundJob = await tx.backgroundJob.create({
        data: {
          tenantId: context.tenantId,
          jobType: BackgroundJobType.EXPORT,
          createdByUserId: context.userId,
          payloadJson: {
            exportType: ExportType.TENANT_EXPORT,
            subject: 'Tenant business records export',
            includeFiles,
            scope: scopeJson,
          },
        },
      });

      const exportJob = await tx.exportJob.create({
        data: {
          tenantId: context.tenantId,
          exportType: ExportType.TENANT_EXPORT,
          subject: 'Tenant business records export',
          filtersJson: {
            includeFiles,
            scope: scopeJson,
          },
          status: ExportJobStatus.QUEUED,
          jobId: backgroundJob.id,
        },
        include: this.exportJobInclude(),
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'TENANT_EXPORT_REQUESTED',
          entityType: 'ExportJob',
          entityId: exportJob.id,
          metadata: {
            backgroundJobId: backgroundJob.id,
            includeFiles,
            reason,
            scope: scopeJson,
          },
        },
      });

      return exportJob;
    });
  }

  listSupportAccessGrants(context: TenantContext) {
    return this.prisma.supportAccessGrant.findMany({
      where: { tenantId: context.tenantId },
      include: this.supportAccessGrantInclude(),
      orderBy: [{ status: 'asc' }, { expiresAt: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async createSupportAccessGrant(context: TenantContext, dto: CreateSupportAccessGrantDto) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('Support access reason is required.');
    }

    const expiresAt = new Date(dto.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
      throw new BadRequestException('Support access expiry must be in the future.');
    }

    const scopeJson = this.sanitizeJson(dto.scope ?? {});
    const supportOperatorEmail = dto.supportOperatorEmail?.trim().toLowerCase() || undefined;

    return this.prisma.$transaction(async (tx) => {
      // This grant records tenant approval only; it does not bypass membership or RBAC checks.
      const grant = await tx.supportAccessGrant.create({
        data: {
          tenantId: context.tenantId,
          supportOperatorEmail,
          reason,
          scopeJson,
          expiresAt,
          approvedByTenantUserId: context.userId,
        },
        include: this.supportAccessGrantInclude(),
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'SUPPORT_ACCESS_GRANTED',
          entityType: 'SupportAccessGrant',
          entityId: grant.id,
          metadata: {
            supportOperatorEmail: grant.supportOperatorEmail,
            expiresAt: grant.expiresAt.toISOString(),
            scope: grant.scopeJson,
          },
        },
      });

      return grant;
    });
  }

  async revokeSupportAccessGrant(
    context: TenantContext,
    grantId: string,
    dto: RevokeSupportAccessGrantDto,
  ) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('Support access revoke reason is required.');
    }

    return this.prisma.$transaction(async (tx) => {
      const grant = await tx.supportAccessGrant.findFirst({
        where: { id: grantId, tenantId: context.tenantId },
      });

      if (!grant) {
        throw new NotFoundException('Support access grant not found for this tenant.');
      }

      if (grant.status !== SupportAccessGrantStatus.ACTIVE) {
        throw new BadRequestException('Only active support access grants can be revoked.');
      }

      const revokedGrant = await tx.supportAccessGrant.update({
        where: { id: grant.id },
        data: {
          status: SupportAccessGrantStatus.REVOKED,
          revokedAt: new Date(),
          revokedByTenantUserId: context.userId,
          revokeReason: reason,
        },
        include: this.supportAccessGrantInclude(),
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'SUPPORT_ACCESS_REVOKED',
          entityType: 'SupportAccessGrant',
          entityId: revokedGrant.id,
          metadata: {
            supportOperatorEmail: revokedGrant.supportOperatorEmail,
            revokeReason: reason,
          },
        },
      });

      return revokedGrant;
    });
  }

  listRetentionPolicies(context: TenantContext) {
    return this.prisma.tenantRetentionPolicy.findMany({
      where: { tenantId: context.tenantId },
      include: this.retentionPolicyInclude(),
      orderBy: { subject: 'asc' },
    });
  }

  async upsertRetentionPolicy(context: TenantContext, dto: UpsertRetentionPolicyDto) {
    this.validateRetentionWindow(dto.subject, dto.retainForDays);
    const notes = dto.notes?.trim() || undefined;

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${context.tenantId} FOR UPDATE`;
      const policy = await tx.tenantRetentionPolicy.upsert({
        where: {
          tenantId_subject: {
            tenantId: context.tenantId,
            subject: dto.subject,
          },
        },
        create: {
          tenantId: context.tenantId,
          subject: dto.subject,
          retainForDays: dto.retainForDays,
          isEnabled: dto.isEnabled ?? true,
          legalHold: dto.legalHold ?? false,
          notes,
          updatedByUserId: context.userId,
        },
        update: {
          retainForDays: dto.retainForDays,
          isEnabled: dto.isEnabled,
          legalHold: dto.legalHold,
          notes,
          updatedByUserId: context.userId,
        },
        include: this.retentionPolicyInclude(),
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'RETENTION_POLICY_UPSERTED',
          entityType: 'TenantRetentionPolicy',
          entityId: policy.id,
          metadata: {
            subject: policy.subject,
            retainForDays: policy.retainForDays,
            isEnabled: policy.isEnabled,
            legalHold: policy.legalHold,
          },
        },
      });

      return policy;
    });
  }

  private async jobSourceWhere(context: TenantContext): Promise<Prisma.BackgroundJobWhereInput> {
    const keys = context.membershipId
      ? await currentPermissions(this.prisma, context)
      : new Set<string>();
    return {
      reportSnapshots: {
        every: {
          savedReport: visibleReportWhere(context),
          reportKey: {
            in: keys.has('reports.read')
              ? Object.values(SavedReportKey).filter((key) =>
                  reportPermissions(key).every((permission) => keys.has(permission)),
                )
              : [],
          },
        },
      },
      documentRenders: {
        every: {
          tenantId: context.tenantId,
          entityType: {
            in: keys.has('documents.manage')
              ? Object.values(DocumentRenderEntityType).filter((type) =>
                  keys.has(documentPermission(type)),
                )
              : [],
          },
        },
      },
    };
  }

  private backgroundJobInclude() {
    return {
      createdByUser: { select: { id: true, email: true, displayName: true } },
      // Linked records explain why a job exists without letting this console mutate worker state.
      exportJobs: { select: { id: true, exportType: true, subject: true, status: true } },
      emailDispatches: { select: { id: true, recipientEmail: true, subject: true, status: true } },
      documentRenders: { select: { id: true, entityType: true, entityId: true, status: true } },
      reportSnapshots: { select: { id: true, reportKey: true, status: true } },
    };
  }

  private subscriptionInclude(): Prisma.TenantSubscriptionInclude {
    return {
      tenant: {
        include: {
          marketProfile: { select: { code: true, name: true } },
          marketSettings: {
            select: {
              baseCurrency: true,
              marketProfile: { select: { code: true, name: true } },
            },
          },
        },
      },
      platformPlan: {
        include: {
          marketPrices: {
            where: { isActive: true },
            include: { marketProfile: { select: { code: true, name: true } } },
          },
        },
      },
    };
  }

  private tenantMarket(subscription: {
    tenant: {
      baseCurrency: string;
      marketProfile?: { code: string; name: string } | null;
      marketSettings?: {
        baseCurrency: string;
        marketProfile?: { code: string; name: string } | null;
      } | null;
    };
  }) {
    return {
      baseCurrency:
        subscription.tenant.marketSettings?.baseCurrency ?? subscription.tenant.baseCurrency,
      marketProfile:
        subscription.tenant.marketSettings?.marketProfile ??
        subscription.tenant.marketProfile ??
        null,
    };
  }

  private jsonStringArray(value: Prisma.JsonValue | undefined) {
    if (!Array.isArray(value)) {
      return null;
    }

    return value.filter((item): item is string => typeof item === 'string');
  }

  private exportJobInclude(): Prisma.ExportJobInclude {
    return {
      job: true,
      file: true,
    };
  }

  private supportAccessGrantInclude(): Prisma.SupportAccessGrantInclude {
    return {
      approvedByTenantUser: { select: { id: true, email: true, displayName: true } },
      revokedByTenantUser: { select: { id: true, email: true, displayName: true } },
    };
  }

  private retentionPolicyInclude(): Prisma.TenantRetentionPolicyInclude {
    return {
      updatedByUser: { select: { id: true, email: true, displayName: true } },
    };
  }

  private validateRetentionWindow(subject: TenantRetentionSubject, retainForDays: number) {
    if (
      subject === TenantRetentionSubject.AUDIT_EVENTS ||
      subject === TenantRetentionSubject.SUPPORT_ACCESS_GRANTS
    ) {
      if (retainForDays < 365) {
        throw new BadRequestException(
          'Audit and support access records must be retained for at least 365 days.',
        );
      }
    }
  }

  private sanitizeJson(value: Record<string, unknown>): Prisma.InputJsonObject {
    const serialized = JSON.stringify(value);
    return JSON.parse(serialized) as Prisma.InputJsonObject;
  }

  private backgroundJobStatusCounts(
    rows: Array<{ status: BackgroundJobStatus; _count: { status: number } }>,
  ) {
    return {
      queued: this.countForStatus(rows, BackgroundJobStatus.QUEUED),
      running: this.countForStatus(rows, BackgroundJobStatus.RUNNING),
      completed: this.countForStatus(rows, BackgroundJobStatus.COMPLETED),
      failed: this.countForStatus(rows, BackgroundJobStatus.FAILED),
      cancelled: this.countForStatus(rows, BackgroundJobStatus.CANCELLED),
    };
  }

  private countForStatus(
    rows: Array<{ status: BackgroundJobStatus; _count: { status: number } }>,
    status: BackgroundJobStatus,
  ) {
    return rows.find((row) => row.status === status)?._count.status ?? 0;
  }
}
