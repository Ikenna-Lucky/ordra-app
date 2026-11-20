import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { StoredFileVisibility } from '@prisma/client';
import { FilesService } from './files.service';

describe('FilesService', () => {
  it('creates a short-lived placeholder download URL for a tenant-owned file', async () => {
    const prisma = {
      storedFile: {
        findFirst: jest.fn().mockResolvedValue(storedFile()),
      },
      membership: {
        findFirst: jest.fn().mockResolvedValue({
          roles: [
            {
              role: {
                tenantId: 'tenant_1',
                permissions: ['operations.data_export.manage', 'files.read', 'locations.all'].map(
                  (key) => ({ permission: { key } }),
                ),
              },
            },
          ],
        }),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
      },
    };
    const storage = {
      createDownloadUrl: jest.fn().mockResolvedValue({
        provider: 'placeholder',
        downloadUrl: 'ordra://stored-files/tenants%2Ftenant_1%2Fexports%2Fexport_1.json?token=abc',
      }),
    };
    const service = new FilesService(prisma as never, storage as never);

    const result = await service.createDownloadUrl(
      { tenantId: 'tenant_1', userId: 'user_1', membershipId: 'membership_1' },
      'file_1',
    );

    expect(prisma.storedFile.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'file_1',
        tenantId: 'tenant_1',
      },
      include: {
        exportJobs: {
          select: {
            id: true,
            tenantId: true,
            status: true,
            expiresAt: true,
            exportType: true,
            job: { select: { resultJson: true } },
          },
        },
        documentRenders: true,
        reportSnapshots: { include: { savedReport: true } },
      },
    });
    expect(result).toMatchObject({
      fileId: 'file_1',
      fileName: 'tenant-export-export_1.json',
      mimeType: 'application/json',
      sizeBytes: 512,
      checksum: 'checksum_1',
      visibility: StoredFileVisibility.EXPORT,
      provider: 'placeholder',
    });
    expect(result.downloadUrl).toBe(
      'ordra://stored-files/tenants%2Ftenant_1%2Fexports%2Fexport_1.json?token=abc',
    );
    expect(typeof result.expiresAt).toBe('string');
    expect(storage.createDownloadUrl).toHaveBeenCalledWith({
      storageKey: 'tenants/tenant_1/exports/export_1.json',
      fileName: 'tenant-export-export_1.json',
      mimeType: 'application/json',
      expiresAt: expect.any(Date) as Date,
    });
    expect(prisma.auditEvent.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_1',
        userId: 'user_1',
        action: 'STORED_FILE_DOWNLOAD_URL_REQUESTED',
        entityType: 'StoredFile',
        entityId: 'file_1',
        metadata: {
          storageKey: 'tenants/tenant_1/exports/export_1.json',
          visibility: StoredFileVisibility.EXPORT,
          expiresAt: expect.any(String) as string,
        },
      },
    });
  });

  it('does not reveal whether another tenant owns the file', async () => {
    const prisma = {
      storedFile: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      auditEvent: {
        create: jest.fn(),
      },
    };
    const service = new FilesService(prisma as never, { createDownloadUrl: jest.fn() } as never);

    await expect(
      service.createDownloadUrl({ tenantId: 'tenant_2', userId: 'user_1' }, 'file_1'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.auditEvent.create).not.toHaveBeenCalled();
  });

  it('requires export permission in addition to file read access', async () => {
    const prisma = {
      storedFile: { findFirst: jest.fn().mockResolvedValue(storedFile()) },
      membership: { findFirst: jest.fn().mockResolvedValue({ roles: [] }) },
      auditEvent: { create: jest.fn() },
    };
    const storage = { createDownloadUrl: jest.fn() };
    const service = new FilesService(prisma as never, storage as never);

    await expect(
      service.createDownloadUrl(
        {
          tenantId: 'tenant_1',
          userId: 'user_1',
          membershipId: 'membership_1',
        },
        'file_1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.createDownloadUrl).not.toHaveBeenCalled();
    expect(prisma.auditEvent.create).not.toHaveBeenCalled();
  });

  it('rejects expired export files', async () => {
    const prisma = {
      storedFile: {
        findFirst: jest.fn().mockResolvedValue(
          storedFile({
            exportJobs: [
              {
                id: 'export_1',
                tenantId: 'tenant_1',
                status: 'COMPLETED',
                expiresAt: new Date('2020-01-01T00:00:00.000Z'),
                job: { resultJson: { persisted: true } },
              },
            ],
          }),
        ),
      },
      auditEvent: {
        create: jest.fn(),
      },
    };
    const service = new FilesService(prisma as never, { createDownloadUrl: jest.fn() } as never);

    await expect(
      service.createDownloadUrl({ tenantId: 'tenant_1', userId: 'user_1' }, 'file_1'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.auditEvent.create).not.toHaveBeenCalled();
  });

  it('rejects a completed export whose artifact was never persisted', async () => {
    const prisma = {
      storedFile: {
        findFirst: jest.fn().mockResolvedValue(
          storedFile({
            exportJobs: [
              {
                id: 'export_1',
                tenantId: 'tenant_1',
                status: 'COMPLETED',
                expiresAt: new Date('2099-01-01T00:00:00.000Z'),
                job: { resultJson: { persisted: false } },
              },
            ],
          }),
        ),
      },
      auditEvent: { create: jest.fn() },
    };
    const storage = { createDownloadUrl: jest.fn() };
    const service = new FilesService(prisma as never, storage as never);

    await expect(
      service.createDownloadUrl({ tenantId: 'tenant_1', userId: 'user_1' }, 'file_1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.createDownloadUrl).not.toHaveBeenCalled();
  });
});

function storedFile(overrides: Partial<StoredFileFixture> = {}): StoredFileFixture {
  return {
    id: 'file_1',
    tenantId: 'tenant_1',
    storageKey: 'tenants/tenant_1/exports/export_1.json',
    fileName: 'tenant-export-export_1.json',
    mimeType: 'application/json',
    sizeBytes: 512,
    checksum: 'checksum_1',
    visibility: StoredFileVisibility.EXPORT,
    createdByUserId: 'user_1',
    createdAt: new Date('2026-10-07T08:00:00.000Z'),
    updatedAt: new Date('2026-10-07T08:00:00.000Z'),
    exportJobs: [
      {
        id: 'export_1',
        tenantId: 'tenant_1',
        status: 'COMPLETED',
        exportType: 'TENANT_EXPORT',
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
        job: { resultJson: { persisted: true } },
      },
    ],
    documentRenders: [],
    reportSnapshots: [],
    ...overrides,
  };
}

type StoredFileFixture = {
  id: string;
  tenantId: string;
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string | null;
  visibility: StoredFileVisibility;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  exportJobs: Array<{
    id: string;
    tenantId: string;
    status: string;
    exportType?: string;
    expiresAt: Date | null;
    job: { resultJson: { persisted: boolean } };
  }>;
  documentRenders: [];
  reportSnapshots: [];
};
