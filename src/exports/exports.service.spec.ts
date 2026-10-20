import { ExportsService } from './exports.service';
import { ExportType } from '@prisma/client';

describe('ExportsService listing', () => {
  it('paginates export history within the authenticated tenant', async () => {
    const items = [{ id: 'export-2', tenantId: 'tenant-1' }];
    const prisma = {
      exportJob: {
        findMany: jest.fn().mockResolvedValue(items),
        count: jest.fn().mockResolvedValue(21),
      },
      $transaction: jest.fn().mockResolvedValue([items, 21]),
    };
    const service = new ExportsService(prisma as never);

    await expect(service.listExportJobs({ tenantId: 'tenant-1' }, { page: 2, pageSize: 20 }))
      .resolves.toEqual({ items, page: 2, pageSize: 20, total: 21, totalPages: 2 });
    expect(prisma.exportJob.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: 'tenant-1' },
      skip: 20,
      take: 20,
    }));
    expect(prisma.exportJob.count).toHaveBeenCalledWith({ where: { tenantId: 'tenant-1' } });
  });

  it('limits tenant-export history to the tenant export type', async () => {
    const prisma = {
      exportJob: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn().mockResolvedValue([[], 0]),
    };
    const service = new ExportsService(prisma as never);

    await service.listExportJobs(
      { tenantId: 'tenant-1' },
      { page: 1, pageSize: 20 },
      ExportType.TENANT_EXPORT,
    );

    const where = { tenantId: 'tenant-1', exportType: ExportType.TENANT_EXPORT };
    expect(prisma.exportJob.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(prisma.exportJob.count).toHaveBeenCalledWith({ where });
  });
});
