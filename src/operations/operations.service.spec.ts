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
  ProductType,
  PurchaseOrderStatus,
  SalesOrderStatus,
  TenantRetentionSubject,
  SupplierBillStatus,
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
        groupBy: record('stockBalance', 'groupBy', [{ productId: 'prod_1' }, { productId: 'prod_2' }]),
      },
      salesOrder: { count: record('salesOrder', 'count', 8) },
      purchaseOrder: { count: record('purchaseOrder', 'count', 9) },
      invoice: { count: record('invoice', 'count', 10) },
      supplierBill: { count: record('supplierBill', 'count', 11) },
      accountingPeriod: { count: record('accountingPeriod', 'count', 12) },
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
    const service = new OperationsService(prisma as never);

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
          args: { where: { tenantId: 'tenant_1', isActive: true, productType: ProductType.STOCKED } },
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
    const service = new OperationsService(prisma as never);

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
    const service = new OperationsService(prisma as never);

    await expect(
      service.requestTenantExport(
        { tenantId: 'tenant_1', userId: 'user_1' },
        {
          reason: '  Customer requested portability copy  ',
          includeFiles: false,
          scope: { modules: ['sales', 'finance'] },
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
          subject: 'Tenant data export',
          includeFiles: false,
          scope: { modules: ['sales', 'finance'] },
        },
      },
    });
    expect(tx.exportJob.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        exportType: ExportType.TENANT_EXPORT,
        subject: 'Tenant data export',
        filtersJson: {
          includeFiles: false,
          scope: { modules: ['sales', 'finance'] },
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
          scope: { modules: ['sales', 'finance'] },
        },
      },
    });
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
    const service = new OperationsService(prisma as never);

    await service.revokeSupportAccessGrant(
      { tenantId: 'tenant_1', userId: 'user_1' },
      'grant_1',
      { reason: ' Issue resolved ' },
    );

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
    const service = new OperationsService(prisma as never);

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

  it('rejects short retention windows for audit-sensitive records', async () => {
    const service = new OperationsService({} as never);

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
