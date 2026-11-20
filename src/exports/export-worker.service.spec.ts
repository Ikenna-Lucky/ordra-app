import {
  BackgroundJob,
  BackgroundJobStatus,
  BackgroundJobType,
  ExportJobStatus,
  ExportType,
  StoredFileVisibility,
} from '@prisma/client';
import { ExportWorkerService } from './export-worker.service';
import { Readable } from 'stream';

describe('ExportWorkerService', () => {
  it('registers the export handler on module init', () => {
    const workers = { registerHandler: jest.fn() };
    const service = new ExportWorkerService(
      {} as never,
      workers as never,
      {} as never,
      {} as never,
    );

    service.onModuleInit();

    expect(workers.registerHandler).toHaveBeenCalledWith(
      BackgroundJobType.EXPORT,
      expect.any(Function),
    );
  });

  it('materializes a tenant-scoped export file metadata record', async () => {
    const job = backgroundJob();
    const exportJob = {
      id: 'export_1',
      tenantId: 'tenant_1',
      exportType: ExportType.TENANT_EXPORT,
      subject: 'Tenant data export',
      filtersJson: { includeFiles: false },
      status: ExportJobStatus.QUEUED,
      file: null,
    };
    const storedFile = {
      id: 'file_1',
      storageKey: 'tenants/tenant_1/exports/export_1.json',
    };
    const tx = {
      exportJob: {
        findFirst: jest.fn().mockResolvedValue(exportJob),
        update: jest.fn().mockResolvedValue(exportJob),
      },
      storedFile: {
        upsert: jest.fn().mockResolvedValue(storedFile),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const prisma = {
      membership: { findFirst: jest.fn().mockResolvedValue(exportActor()) },
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
      exportJob: { updateMany: jest.fn() },
      auditEvent: { create: jest.fn() },
    };
    const service = new ExportWorkerService(
      prisma as never,
      { registerHandler: jest.fn() } as never,
      {
        assertPersistentStorageConfigured: jest.fn(),
        putObject: jest.fn().mockResolvedValue({ provider: 's3_compatible', persisted: true }),
      } as never,
      stubTenantRecords() as never,
    );

    const result = await service.processExportJob(job);

    expect(tx.exportJob.findFirst).toHaveBeenCalledWith({
      where: {
        jobId: 'job_1',
        tenantId: 'tenant_1',
      },
      include: {
        file: true,
      },
    });
    expect(tx.exportJob.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'export_1' },
      data: { status: ExportJobStatus.RUNNING },
    });
    const storedFileUpsert = tx.storedFile.upsert as jest.MockedFunction<
      (args: StoredFileUpsertArgs) => Promise<unknown>
    >;
    const upsertArgs = storedFileUpsert.mock.calls[0]?.[0];
    expect(upsertArgs).toBeDefined();
    if (!upsertArgs) {
      throw new Error('Expected stored file upsert call.');
    }
    expect(upsertArgs.where).toEqual({ storageKey: 'tenants/tenant_1/exports/export_1.json' });
    expect(upsertArgs.create).toMatchObject({
      tenantId: 'tenant_1',
      storageKey: 'tenants/tenant_1/exports/export_1.json',
      fileName: 'tenant-export-export_1.json',
      mimeType: 'application/json',
      visibility: StoredFileVisibility.EXPORT,
      createdByUserId: 'user_1',
    });
    expect(upsertArgs.update).toMatchObject({
      fileName: 'tenant-export-export_1.json',
      visibility: StoredFileVisibility.EXPORT,
      createdByUserId: 'user_1',
    });
    expect(typeof upsertArgs.create.sizeBytes).toBe('number');
    expect(typeof upsertArgs.create.checksum).toBe('string');

    const exportJobUpdate = tx.exportJob.update as jest.MockedFunction<
      (args: ExportJobUpdateArgs) => Promise<unknown>
    >;
    const completionArgs = exportJobUpdate.mock.calls[1]?.[0];
    expect(completionArgs).toBeDefined();
    if (!completionArgs) {
      throw new Error('Expected export completion update call.');
    }
    expect(completionArgs.where).toEqual({ id: 'export_1' });
    expect(completionArgs.data).toMatchObject({
      status: ExportJobStatus.COMPLETED,
      fileId: 'file_1',
    });
    expect(completionArgs.data.expiresAt).toBeInstanceOf(Date);

    const auditCreate = tx.auditEvent.create as jest.MockedFunction<
      (args: AuditCreateArgs) => Promise<unknown>
    >;
    const auditArgs = auditCreate.mock.calls[0]?.[0];
    expect(auditArgs).toBeDefined();
    if (!auditArgs) {
      throw new Error('Expected export materialized audit event.');
    }
    expect(auditArgs.data).toMatchObject({
      tenantId: 'tenant_1',
      userId: 'user_1',
      action: 'EXPORT_JOB_MATERIALIZED',
      entityType: 'ExportJob',
      entityId: 'export_1',
    });
    expect(result.exportJobId).toBe('export_1');
    expect(result.fileId).toBe('file_1');
    expect(result.storageKey).toBe('tenants/tenant_1/exports/export_1.json');
    expect(typeof result.sizeBytes).toBe('number');
    expect(typeof result.checksum).toBe('string');
    expect(result.storageProvider).toBe('s3_compatible');
    expect(result.persisted).toBe(true);
    expect(typeof result.expiresAt).toBe('string');
  });

  it('reuses an already completed export file instead of creating a duplicate', async () => {
    const tx = {
      exportJob: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'export_1',
          tenantId: 'tenant_1',
          status: ExportJobStatus.COMPLETED,
          file: {
            id: 'file_1',
            storageKey: 'tenants/tenant_1/exports/export_1.json',
          },
        }),
        update: jest.fn(),
      },
      storedFile: {
        upsert: jest.fn(),
      },
      auditEvent: {
        create: jest.fn(),
      },
    };
    const prisma = {
      membership: { findFirst: jest.fn().mockResolvedValue(exportActor()) },
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
      exportJob: { updateMany: jest.fn() },
      auditEvent: { create: jest.fn() },
    };
    const service = new ExportWorkerService(
      prisma as never,
      { registerHandler: jest.fn() } as never,
      { assertPersistentStorageConfigured: jest.fn(), putObject: jest.fn() } as never,
      {} as never,
    );

    await expect(service.processExportJob(backgroundJob())).resolves.toEqual({
      exportJobId: 'export_1',
      fileId: 'file_1',
      storageKey: 'tenants/tenant_1/exports/export_1.json',
      reusedExistingFile: true,
    });

    expect(tx.storedFile.upsert).not.toHaveBeenCalled();
    expect(tx.exportJob.update).not.toHaveBeenCalled();
  });

  it('marks an export failed when storage did not persist the artifact', async () => {
    const tx = {
      exportJob: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'export_1',
          tenantId: 'tenant_1',
          exportType: ExportType.TENANT_EXPORT,
          subject: 'Tenant data export',
          filtersJson: {},
          status: ExportJobStatus.QUEUED,
          file: null,
        }),
        update: jest.fn(),
      },
      storedFile: { upsert: jest.fn() },
    };
    const prisma = {
      membership: { findFirst: jest.fn().mockResolvedValue(exportActor()) },
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
      exportJob: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      auditEvent: { create: jest.fn() },
    };
    const service = new ExportWorkerService(
      prisma as never,
      { registerHandler: jest.fn() } as never,
      {
        assertPersistentStorageConfigured: jest.fn(),
        putObject: jest.fn().mockResolvedValue({ provider: 'placeholder', persisted: false }),
      } as never,
      stubTenantRecords() as never,
    );

    await expect(service.processExportJob(backgroundJob())).rejects.toThrow('not configured');
    expect(tx.storedFile.upsert).not.toHaveBeenCalled();
    expect(prisma.exportJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: ExportJobStatus.FAILED },
      }),
    );
  });

  it('marks the tenant export job failed when materialization fails', async () => {
    const tx = {
      exportJob: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const prisma = {
      membership: { findFirst: jest.fn().mockResolvedValue(exportActor()) },
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
      exportJob: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const service = new ExportWorkerService(
      prisma as never,
      { registerHandler: jest.fn() } as never,
      { assertPersistentStorageConfigured: jest.fn(), putObject: jest.fn() } as never,
      {} as never,
    );

    await expect(service.processExportJob(backgroundJob())).rejects.toThrow(
      'Export job not found for claimed background job.',
    );

    expect(prisma.exportJob.updateMany).toHaveBeenCalledWith({
      where: {
        jobId: 'job_1',
        tenantId: 'tenant_1',
        status: { in: [ExportJobStatus.QUEUED, ExportJobStatus.RUNNING] },
      },
      data: {
        status: ExportJobStatus.FAILED,
      },
    });
    expect(prisma.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'EXPORT_JOB_FAILED',
        entityType: 'BackgroundJob',
        entityId: 'job_1',
        metadata: {
          errorMessage: 'Export job not found for claimed background job.',
        },
      },
    });
  });
});

function stubTenantRecords() {
  return {
    create: jest.fn().mockResolvedValue({
      path: 'records.json',
      sizeBytes: 2,
      checksum: 'hash',
      counts: {},
      createReadStream: () => Readable.from('{}'),
      dispose: jest.fn().mockResolvedValue(undefined),
    }),
  };
}

function backgroundJob(overrides: Partial<BackgroundJob> = {}): BackgroundJob {
  return {
    id: 'job_1',
    tenantId: 'tenant_1',
    jobType: BackgroundJobType.EXPORT,
    status: BackgroundJobStatus.RUNNING,
    progressPercent: 0,
    payloadJson: null,
    resultJson: null,
    errorMessage: null,
    createdByUserId: 'user_1',
    startedAt: new Date('2026-10-07T08:00:00.000Z'),
    finishedAt: null,
    createdAt: new Date('2026-10-07T08:00:00.000Z'),
    updatedAt: new Date('2026-10-07T08:00:00.000Z'),
    ...overrides,
  };
}

type StoredFileUpsertArgs = {
  where: { storageKey: string };
  create: {
    tenantId: string;
    storageKey: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    checksum: string;
    visibility: StoredFileVisibility;
    createdByUserId: string | null;
  };
  update: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    checksum: string;
    visibility: StoredFileVisibility;
    createdByUserId: string | null;
  };
};

type ExportJobUpdateArgs = {
  where: { id: string };
  data: {
    status: ExportJobStatus;
    fileId?: string;
    expiresAt?: Date;
  };
};

type AuditCreateArgs = {
  data: {
    tenantId: string;
    userId: string | null;
    action: string;
    entityType: string;
    entityId: string;
  };
};

function exportActor() {
  return {
    roles: [
      {
        role: {
          tenantId: 'tenant_1',
          permissions: [
            { permission: { key: 'locations.all' } },
            { permission: { key: 'exports.manage' } },
            { permission: { key: 'operations.data_export.manage' } },
          ],
        },
      },
    ],
  };
}
