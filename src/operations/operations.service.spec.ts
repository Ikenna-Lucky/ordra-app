import {
  AccountingPeriodStatus,
  BackgroundJobType,
  BackgroundJobStatus,
  ExportJobStatus,
  ExportType,
  InvoiceStatus,
  JournalStatus,
  MembershipStatus,
  PartnerType,
  PlatformInvoiceStatus,
  PlatformPaymentProvider,
  ProductType,
  PurchaseOrderStatus,
  SalesOrderStatus,
  TenantRetentionSubject,
  SupplierBillStatus,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { OperationsService } from './operations.service';

describe('OperationsService', () => {
  it('builds a tenant-scoped usage summary', async () => {
    const calls: Array<{ model: string; method: string; args: unknown }> = [];
    const record = (model: string, method: string, result: unknown) => {
      return jest.fn((args) => {
        calls.push({ model, method, args });
        return Promise.resolve(result);
      });
    };
    const prisma = {
      membership: { count: record('membership', 'count', 2) },
      branch: { count: record('branch', 'count', 3) },
      warehouse: { count: record('warehouse', 'count', 4) },
      product: { count: record('product', 'count', 5) },
      partner: { count: record('partner', 'count', 6) },
      stockBalance: {
        count: record('stockBalance', 'count', 7),
        groupBy: record('stockBalance', 'groupBy', [
          { productId: 'prod_1' },
          { productId: 'prod_2' },
        ]),
      },
      salesOrder: { count: record('salesOrder', 'count', 8) },
      purchaseOrder: { count: record('purchaseOrder', 'count', 9) },
      invoice: { count: record('invoice', 'count', 10) },
      supplierBill: { count: record('supplierBill', 'count', 11) },
      accountingPeriod: { count: record('accountingPeriod', 'count', 12) },
      financePostingAccountMapping: { count: record('financePostingAccountMapping', 'count', 5) },
      journal: { count: record('journal', 'count', 13) },
      backgroundJob: {
        groupBy: record('backgroundJob', 'groupBy', [
          { status: BackgroundJobStatus.QUEUED, _count: { status: 4 } },
          { status: BackgroundJobStatus.FAILED, _count: { status: 1 } },
        ]),
      },
      exportJob: { count: record('exportJob', 'count', 14) },
      documentRender: { count: record('documentRender', 'count', 15) },
      emailDispatch: { count: record('emailDispatch', 'count', 16) },
      reportSnapshot: { count: record('reportSnapshot', 'count', 17) },
      storedFile: {
        count: record('storedFile', 'count', 18),
        aggregate: record('storedFile', 'aggregate', { _sum: { sizeBytes: 2048 } }),
      },
    };
    const service = new OperationsService(prisma as never, {} as never);

    const summary = await service.getUsageSummary({ tenantId: 'tenant_1', userId: 'user_1' });

    expect(summary).toMatchObject({
      tenantId: 'tenant_1',
      users: {
        activeMemberships: 2,
        invitedMemberships: 2,
        disabledMemberships: 2,
      },
      inventory: {
        stockBalanceRows: 7,
        productsWithStockBalances: 2,
      },
      workload: {
        backgroundJobs: {
          queued: 4,
          running: 0,
          completed: 0,
          failed: 1,
          cancelled: 0,
        },
      },
      storage: {
        storedFiles: 18,
        storedFileSizeBytes: 2048,
      },
    });

    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          model: 'membership',
          args: { where: { tenantId: 'tenant_1', status: MembershipStatus.ACTIVE } },
        }),
        expect.objectContaining({
          model: 'branch',
          args: { where: { tenantId: 'tenant_1', isActive: true } },
        }),
        expect.objectContaining({
          model: 'product',
          args: {
            where: { tenantId: 'tenant_1', isActive: true, productType: ProductType.STOCKED },
          },
        }),
        expect.objectContaining({
          model: 'partner',
          args: {
            where: {
              tenantId: 'tenant_1',
              isActive: true,
              partnerType: { in: [PartnerType.CUSTOMER, PartnerType.BOTH] },
            },
          },
        }),
        expect.objectContaining({
          model: 'salesOrder',
          args: {
            where: {
              tenantId: 'tenant_1',
              status: {
                in: [
                  SalesOrderStatus.DRAFT,
                  SalesOrderStatus.AWAITING_APPROVAL,
                  SalesOrderStatus.APPROVED,
                  SalesOrderStatus.PARTIALLY_FULFILLED,
                ],
              },
            },
          },
        }),
        expect.objectContaining({
          model: 'purchaseOrder',
          args: {
            where: {
              tenantId: 'tenant_1',
              status: {
                in: [
                  PurchaseOrderStatus.DRAFT,
                  PurchaseOrderStatus.AWAITING_APPROVAL,
                  PurchaseOrderStatus.APPROVED,
                  PurchaseOrderStatus.PARTIALLY_RECEIVED,
                ],
              },
            },
          },
        }),
        expect.objectContaining({
          model: 'invoice',
          args: { where: { tenantId: 'tenant_1', status: InvoiceStatus.DRAFT } },
        }),
        expect.objectContaining({
          model: 'supplierBill',
          args: { where: { tenantId: 'tenant_1', status: SupplierBillStatus.POSTED } },
        }),
        expect.objectContaining({
          model: 'accountingPeriod',
          args: { where: { tenantId: 'tenant_1', status: AccountingPeriodStatus.LOCKED } },
        }),
        expect.objectContaining({
          model: 'journal',
          args: { where: { tenantId: 'tenant_1', status: JournalStatus.POSTED } },
        }),
      ]),
    );
  });

  it('lists background jobs with a stable paginated response', async () => {
    const jobs = [{ id: 'job_1' }, { id: 'job_2' }];
    const prisma = {
      $transaction: jest.fn((operations: Array<Promise<unknown>>) => Promise.all(operations)),
      backgroundJob: {
        findMany: jest.fn().mockResolvedValue(jobs),
        count: jest.fn().mockResolvedValue(12),
      },
    };
    const service = new OperationsService(prisma as never, {} as never);

    await expect(
      service.listBackgroundJobs(
        { tenantId: 'tenant_1', userId: 'user_1' },
        {
          status: BackgroundJobStatus.FAILED,
          jobType: BackgroundJobType.EXPORT,
          page: 2,
          pageSize: 5,
        },
      ),
    ).resolves.toEqual({
      items: jobs,
      page: 2,
      pageSize: 5,
      total: 12,
      totalPages: 3,
    });

    const where = {
      tenantId: 'tenant_1',
      status: BackgroundJobStatus.FAILED,
      jobType: BackgroundJobType.EXPORT,
      reportSnapshots: {
        every: {
          savedReport: {
            tenantId: 'tenant_1',
            status: 'ACTIVE',
            OR: [{ isShared: true }, { createdByUserId: 'user_1' }],
          },
          reportKey: { in: [] },
        },
      },
      documentRenders: { every: { tenantId: 'tenant_1', entityType: { in: [] } } },
    };
    expect(prisma.backgroundJob.findMany).toHaveBeenCalledWith({
      where,
      include: expect.any(Object) as object,
      orderBy: { createdAt: 'desc' },
      skip: 5,
      take: 5,
    });
    expect(prisma.backgroundJob.count).toHaveBeenCalledWith({ where });
  });

  it('creates a tenant-approved support access grant with an audit event', async () => {
    const createdGrant = {
      id: 'grant_1',
      tenantId: 'tenant_1',
      supportOperatorEmail: 'support@ordra.test',
      reason: 'Investigate failed export job',
      scopeJson: { records: ['exports'] },
      expiresAt: new Date('2099-01-01T10:00:00.000Z'),
    };
    const tx = {
      supportAccessGrant: {
        create: jest.fn().mockResolvedValue(createdGrant),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new OperationsService(prisma as never, {} as never);

    await expect(
      service.createSupportAccessGrant(
        { tenantId: 'tenant_1', userId: 'user_1' },
        {
          supportOperatorEmail: 'Support@Ordra.Test',
          reason: '  Investigate failed export job  ',
          scope: { records: ['exports'] },
          expiresAt: '2099-01-01T10:00:00.000Z',
        },
      ),
    ).resolves.toBe(createdGrant);

    expect(tx.supportAccessGrant.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        supportOperatorEmail: 'support@ordra.test',
        reason: 'Investigate failed export job',
        scopeJson: { records: ['exports'] },
        expiresAt: new Date('2099-01-01T10:00:00.000Z'),
        approvedByTenantUserId: 'user_1',
      },
      include: supportAccessGrantInclude,
    });
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'SUPPORT_ACCESS_GRANTED',
        entityType: 'SupportAccessGrant',
        entityId: 'grant_1',
        metadata: {
          supportOperatorEmail: 'support@ordra.test',
          expiresAt: '2099-01-01T10:00:00.000Z',
          scope: { records: ['exports'] },
        },
      },
    });
  });

  it('queues a tenant data export request with audit metadata', async () => {
    const backgroundJob = { id: 'job_1' };
    const exportJob = {
      id: 'export_1',
      tenantId: 'tenant_1',
      exportType: ExportType.TENANT_EXPORT,
      subject: 'Tenant data export',
      jobId: 'job_1',
    };
    const tx = {
      backgroundJob: {
        create: jest.fn().mockResolvedValue(backgroundJob),
      },
      exportJob: {
        create: jest.fn().mockResolvedValue(exportJob),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new OperationsService(prisma as never, {} as never);

    await expect(
      service.requestTenantExport(
        { tenantId: 'tenant_1', userId: 'user_1' },
        {
          reason: '  Customer requested portability copy  ',
          includeFiles: false,
          scope: {},
        },
      ),
    ).resolves.toBe(exportJob);

    expect(tx.backgroundJob.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        jobType: BackgroundJobType.EXPORT,
        createdByUserId: 'user_1',
        payloadJson: {
          exportType: ExportType.TENANT_EXPORT,
          subject: 'Tenant business records export',
          includeFiles: false,
          scope: {},
        },
      },
    });
    expect(tx.exportJob.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        exportType: ExportType.TENANT_EXPORT,
        subject: 'Tenant business records export',
        filtersJson: {
          includeFiles: false,
          scope: {},
        },
        status: ExportJobStatus.QUEUED,
        jobId: 'job_1',
      },
      include: exportJobInclude,
    });
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'TENANT_EXPORT_REQUESTED',
        entityType: 'ExportJob',
        entityId: 'export_1',
        metadata: {
          backgroundJobId: 'job_1',
          includeFiles: false,
          reason: 'Customer requested portability copy',
          scope: {},
        },
      },
    });
  });

  it('rejects tenant export options that the worker cannot fulfill', () => {
    const service = new OperationsService({} as never, {} as never);
    expect(() =>
      service.requestTenantExport(
        { tenantId: 'tenant_1', userId: 'user_1' },
        { includeFiles: true },
      ),
    ).toThrow('Stored file contents are not supported');
    expect(() =>
      service.requestTenantExport(
        { tenantId: 'tenant_1', userId: 'user_1' },
        { scope: { modules: ['sales'] } },
      ),
    ).toThrow('Custom export scopes are not supported');
  });

  it('revokes only a tenant-owned active support access grant', async () => {
    const tx = {
      supportAccessGrant: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'grant_1',
          tenantId: 'tenant_1',
          status: 'ACTIVE',
        }),
        update: jest.fn().mockResolvedValue({
          id: 'grant_1',
          tenantId: 'tenant_1',
          supportOperatorEmail: 'support@ordra.test',
          revokeReason: 'Issue resolved',
        }),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new OperationsService(prisma as never, {} as never);

    await service.revokeSupportAccessGrant({ tenantId: 'tenant_1', userId: 'user_1' }, 'grant_1', {
      reason: ' Issue resolved ',
    });

    expect(tx.supportAccessGrant.findFirst).toHaveBeenCalledWith({
      where: { id: 'grant_1', tenantId: 'tenant_1' },
    });
    expect(tx.supportAccessGrant.update).toHaveBeenCalledWith({
      where: { id: 'grant_1' },
      data: {
        status: 'REVOKED',
        revokedAt: expect.any(Date) as Date,
        revokedByTenantUserId: 'user_1',
        revokeReason: 'Issue resolved',
      },
      include: supportAccessGrantInclude,
    });
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'SUPPORT_ACCESS_REVOKED',
        entityType: 'SupportAccessGrant',
        entityId: 'grant_1',
        metadata: {
          supportOperatorEmail: 'support@ordra.test',
          revokeReason: 'Issue resolved',
        },
      },
    });
  });

  it('upserts a tenant retention policy with audit history', async () => {
    const savedPolicy = {
      id: 'retention_1',
      tenantId: 'tenant_1',
      subject: TenantRetentionSubject.STORED_FILES,
      retainForDays: 180,
      isEnabled: true,
      legalHold: false,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      tenantRetentionPolicy: {
        upsert: jest.fn().mockResolvedValue(savedPolicy),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new OperationsService(prisma as never, {} as never);

    await expect(
      service.upsertRetentionPolicy(
        { tenantId: 'tenant_1', userId: 'user_1' },
        {
          subject: TenantRetentionSubject.STORED_FILES,
          retainForDays: 180,
          isEnabled: true,
          legalHold: false,
          notes: ' Keep files for statutory review ',
        },
      ),
    ).resolves.toBe(savedPolicy);

    expect(tx.tenantRetentionPolicy.upsert).toHaveBeenCalledWith({
      where: {
        tenantId_subject: {
          tenantId: 'tenant_1',
          subject: TenantRetentionSubject.STORED_FILES,
        },
      },
      create: {
        tenantId: 'tenant_1',
        subject: TenantRetentionSubject.STORED_FILES,
        retainForDays: 180,
        isEnabled: true,
        legalHold: false,
        notes: 'Keep files for statutory review',
        updatedByUserId: 'user_1',
      },
      update: {
        retainForDays: 180,
        isEnabled: true,
        legalHold: false,
        notes: 'Keep files for statutory review',
        updatedByUserId: 'user_1',
      },
      include: retentionPolicyInclude,
    });
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'RETENTION_POLICY_UPSERTED',
        entityType: 'TenantRetentionPolicy',
        entityId: 'retention_1',
        metadata: {
          subject: TenantRetentionSubject.STORED_FILES,
          retainForDays: 180,
          isEnabled: true,
          legalHold: false,
        },
      },
    });
  });

  it('initializes a tenant platform invoice payment link with Paystack', async () => {
    const checkout = {
      provider: PlatformPaymentProvider.PAYSTACK,
      authorizationUrl: 'https://checkout.paystack.com/access_code',
      accessCode: 'access_code',
      reference: 'ORDRA-INV-001',
    };
    const tx = {
      platformSubscriptionInvoice: {
        update: jest.fn().mockResolvedValue({
          id: 'platform_invoice_1',
        }),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      platformSubscriptionInvoice: {
        findFirst: jest.fn().mockResolvedValue(platformInvoiceFixture()),
      },
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const checkoutGateway = {
      initializeCheckout: jest.fn().mockResolvedValue(checkout),
    };
    const service = new OperationsService(prisma as never, checkoutGateway as never);

    await expect(
      service.initializePlatformInvoicePayment(
        {
          tenantId: 'tenant_1',
          userId: 'user_1',
          membershipId: 'membership_1',
        },
        'platform_invoice_1',
      ),
    ).resolves.toBe(checkout);

    expect(prisma.platformSubscriptionInvoice.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'platform_invoice_1',
        tenantId: 'tenant_1',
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
                id: 'membership_1',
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
    expect(checkoutGateway.initializeCheckout).toHaveBeenCalledWith({
      email: 'billing@tenant.test',
      amountMinor: 2500000,
      currencyCode: 'USD',
      reference: 'ORDRA-INV-001',
      marketCode: 'NG',
      enabledPaymentProviders: [PlatformPaymentProvider.PAYSTACK, PlatformPaymentProvider.STRIPE],
      metadata: {
        tenantId: 'tenant_1',
        tenantSlug: 'tenant-one',
        tenantName: 'Tenant One',
        invoiceId: 'platform_invoice_1',
        invoiceReference: 'ORDRA-INV-001',
        initiatedByUserId: 'user_1',
      },
    });
    expect(tx.platformSubscriptionInvoice.update).toHaveBeenCalledWith({
      where: { id: 'platform_invoice_1' },
      data: {
        paymentProvider: PlatformPaymentProvider.PAYSTACK,
        providerReference: 'ORDRA-INV-001',
        providerAccessCode: 'access_code',
        paymentCheckoutUrl: 'https://checkout.paystack.com/access_code',
        paymentInitiatedAt: expect.any(Date) as Date,
      },
    });
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'PLATFORM_SUBSCRIPTION_PAYMENT_LINK_CREATED',
        entityType: 'PlatformSubscriptionInvoice',
        entityId: 'platform_invoice_1',
        metadata: {
          provider: PlatformPaymentProvider.PAYSTACK,
          reference: 'ORDRA-INV-001',
          amountMinor: 2500000,
          currencyCode: 'USD',
        },
      },
    });
  });

  it('refuses a cached payment link for an old non-USD invoice', async () => {
    const prisma = {
      platformSubscriptionInvoice: {
        findFirst: jest.fn().mockResolvedValue(
          platformInvoiceFixture({
            currencyCode: 'NGN',
            paymentProvider: PlatformPaymentProvider.PAYSTACK,
            providerAccessCode: 'old-access-code',
            paymentCheckoutUrl: 'https://checkout.paystack.com/old-link',
          }),
        ),
      },
    };
    const checkoutGateway = { initializeCheckout: jest.fn() };
    const service = new OperationsService(prisma as never, checkoutGateway as never);
    await expect(
      service.initializePlatformInvoicePayment(
        { tenantId: 'tenant_1', userId: 'user_1', membershipId: 'membership_1' },
        'platform_invoice_1',
      ),
    ).rejects.toThrow('Ordra supports US dollars (USD) only.');
    expect(checkoutGateway.initializeCheckout).not.toHaveBeenCalled();
  });

  it('reuses an existing Paystack payment link for the tenant invoice', async () => {
    const prisma = {
      platformSubscriptionInvoice: {
        findFirst: jest.fn().mockResolvedValue(
          platformInvoiceFixture({
            paymentProvider: PlatformPaymentProvider.PAYSTACK,
            providerReference: 'ORDRA-INV-001',
            providerAccessCode: 'access_code',
            paymentCheckoutUrl: 'https://checkout.paystack.com/access_code',
          }),
        ),
      },
    };
    const checkoutGateway = {
      initializeCheckout: jest.fn(),
    };
    const service = new OperationsService(prisma as never, checkoutGateway as never);

    await expect(
      service.initializePlatformInvoicePayment(
        {
          tenantId: 'tenant_1',
          userId: 'user_1',
          membershipId: 'membership_1',
        },
        'platform_invoice_1',
      ),
    ).resolves.toEqual({
      provider: PlatformPaymentProvider.PAYSTACK,
      authorizationUrl: 'https://checkout.paystack.com/access_code',
      accessCode: 'access_code',
      reference: 'ORDRA-INV-001',
    });

    expect(checkoutGateway.initializeCheckout).not.toHaveBeenCalled();
  });

  it('verifies a successful Paystack payment and confirms the tenant invoice', async () => {
    const tx = {
      platformSubscriptionInvoice: {
        update: jest.fn().mockResolvedValue({ id: 'platform_invoice_1' }),
      },
      tenantSubscription: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'subscription_1',
          tenantId: 'tenant_1',
          status: TenantSubscriptionStatus.PAST_DUE,
        }),
        update: jest.fn().mockResolvedValue({ id: 'subscription_1' }),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
      platformAuditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'platform_audit_1' }),
      },
    };
    const prisma = {
      platformSubscriptionInvoice: {
        findFirst: jest.fn().mockResolvedValue(
          platformInvoiceFixture({
            providerReference: 'ORDRA-INV-001',
          }),
        ),
      },
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
    };
    const checkoutGateway = {
      currentProvider: jest.fn().mockReturnValue(PlatformPaymentProvider.PAYSTACK),
      verifyTransaction: jest.fn().mockResolvedValue({
        provider: PlatformPaymentProvider.PAYSTACK,
        status: 'success',
        reference: 'ORDRA-INV-001',
        amountMinor: 2500000,
        currencyCode: 'USD',
        paidAt: new Date('2026-10-07T12:00:00.000Z'),
        gatewayResponse: 'Successful',
      }),
    };
    const service = new OperationsService(prisma as never, checkoutGateway as never);

    await expect(
      service.verifyPlatformInvoicePayment(
        { tenantId: 'tenant_1', userId: 'user_1' },
        'platform_invoice_1',
      ),
    ).resolves.toEqual({
      verified: true,
      confirmed: true,
      status: 'success',
    });

    expect(checkoutGateway.verifyTransaction).toHaveBeenCalledWith(
      PlatformPaymentProvider.PAYSTACK,
      'ORDRA-INV-001',
    );
    expect(tx.platformSubscriptionInvoice.update).toHaveBeenCalledWith({
      where: { id: 'platform_invoice_1' },
      data: {
        status: PlatformInvoiceStatus.CONFIRMED_PAID,
        confirmedPaidAt: new Date('2026-10-07T12:00:00.000Z'),
        paymentProvider: PlatformPaymentProvider.PAYSTACK,
        providerReference: 'ORDRA-INV-001',
        providerConfirmedAt: new Date('2026-10-07T12:00:00.000Z'),
      },
    });
    expect(tx.tenantSubscription.update).toHaveBeenCalledWith({
      where: { id: 'subscription_1' },
      data: {
        status: TenantSubscriptionStatus.ACTIVE,
        graceUntil: null,
      },
    });
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'PLATFORM_SUBSCRIPTION_PAYMENT_VERIFIED',
        entityType: 'PlatformSubscriptionInvoice',
        entityId: 'platform_invoice_1',
        metadata: {
          provider: PlatformPaymentProvider.PAYSTACK,
          reference: 'ORDRA-INV-001',
          amountMinor: 2500000,
          currencyCode: 'USD',
          gatewayResponse: 'Successful',
        },
      },
    });
    expect(tx.platformAuditEvent.create).toHaveBeenCalledWith({
      data: {
        action: 'PLATFORM_SUBSCRIPTION_INVOICE_CONFIRMED_BY_PAYSTACK_VERIFY',
        entityType: 'PlatformSubscriptionInvoice',
        entityId: 'platform_invoice_1',
        metadata: {
          tenantId: 'tenant_1',
          provider: PlatformPaymentProvider.PAYSTACK,
          reference: 'ORDRA-INV-001',
          amountMinor: 2500000,
          currencyCode: 'USD',
          gatewayResponse: 'Successful',
        },
      },
    });
  });

  it('records an unconfirmed Paystack verification without marking the invoice paid', async () => {
    const prisma = {
      platformSubscriptionInvoice: {
        findFirst: jest.fn().mockResolvedValue(platformInvoiceFixture()),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const checkoutGateway = {
      currentProvider: jest.fn().mockReturnValue(PlatformPaymentProvider.PAYSTACK),
      verifyTransaction: jest.fn().mockResolvedValue({
        provider: PlatformPaymentProvider.PAYSTACK,
        status: 'abandoned',
        reference: 'ORDRA-INV-001',
        amountMinor: 2500000,
        currencyCode: 'USD',
        paidAt: null,
        gatewayResponse: 'Abandoned',
      }),
    };
    const service = new OperationsService(prisma as never, checkoutGateway as never);

    await expect(
      service.verifyPlatformInvoicePayment(
        { tenantId: 'tenant_1', userId: 'user_1' },
        'platform_invoice_1',
      ),
    ).resolves.toEqual({
      verified: true,
      confirmed: false,
      status: 'abandoned',
      gatewayResponse: 'Abandoned',
    });

    expect(prisma.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'PLATFORM_SUBSCRIPTION_PAYMENT_VERIFICATION_CHECKED',
        entityType: 'PlatformSubscriptionInvoice',
        entityId: 'platform_invoice_1',
        metadata: {
          provider: PlatformPaymentProvider.PAYSTACK,
          reference: 'ORDRA-INV-001',
          status: 'abandoned',
          gatewayResponse: 'Abandoned',
          matched: true,
          confirmed: false,
        },
      },
    });
  });

  it('rejects Paystack verification when the amount does not match the invoice', async () => {
    const prisma = {
      platformSubscriptionInvoice: {
        findFirst: jest.fn().mockResolvedValue(platformInvoiceFixture()),
      },
    };
    const checkoutGateway = {
      currentProvider: jest.fn().mockReturnValue(PlatformPaymentProvider.PAYSTACK),
      verifyTransaction: jest.fn().mockResolvedValue({
        provider: PlatformPaymentProvider.PAYSTACK,
        status: 'success',
        reference: 'ORDRA-INV-001',
        amountMinor: 100,
        currencyCode: 'USD',
        paidAt: new Date('2026-10-07T12:00:00.000Z'),
      }),
    };
    const service = new OperationsService(prisma as never, checkoutGateway as never);

    await expect(
      service.verifyPlatformInvoicePayment(
        { tenantId: 'tenant_1', userId: 'user_1' },
        'platform_invoice_1',
      ),
    ).rejects.toThrow('Payment verification does not match the invoice.');
  });

  it('rejects short retention windows for audit-sensitive records', async () => {
    const service = new OperationsService({} as never, {} as never);

    await expect(
      service.upsertRetentionPolicy(
        { tenantId: 'tenant_1', userId: 'user_1' },
        {
          subject: TenantRetentionSubject.AUDIT_EVENTS,
          retainForDays: 90,
        },
      ),
    ).rejects.toThrow('Audit and support access records must be retained for at least 365 days.');
  });
});

function platformInvoiceFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'platform_invoice_1',
    tenantId: 'tenant_1',
    reference: 'ORDRA-INV-001',
    amountMinor: 2500000,
    currencyCode: 'USD',
    status: PlatformInvoiceStatus.ISSUED,
    paymentProvider: null,
    providerReference: null,
    providerAccessCode: null,
    paymentCheckoutUrl: null,
    tenant: {
      id: 'tenant_1',
      name: 'Tenant One',
      slug: 'tenant-one',
      marketProfile: {
        code: 'NG',
        paymentProvidersJson: [PlatformPaymentProvider.PAYSTACK, PlatformPaymentProvider.STRIPE],
      },
      marketSettings: null,
      memberships: [
        {
          user: {
            email: 'billing@tenant.test',
            displayName: 'Billing Lead',
          },
        },
      ],
    },
    ...overrides,
  };
}

const supportAccessGrantInclude = {
  approvedByTenantUser: { select: { id: true, email: true, displayName: true } },
  revokedByTenantUser: { select: { id: true, email: true, displayName: true } },
};

const exportJobInclude = {
  job: true,
  file: true,
};

const retentionPolicyInclude = {
  updatedByUser: { select: { id: true, email: true, displayName: true } },
};
