import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { TENANT_BUSINESS_MODELS, TenantRecordsExportService } from './tenant-records-export.service';

describe('TenantRecordsExportService', () => {
  it('exports tenant-owned rows from a consistent snapshot and preserves decimal precision', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const productFindMany = jest.fn().mockResolvedValue([{
      id: 'product-1', tenantId: 'tenant-1', reorderLevel: new Prisma.Decimal('12.340000'),
    }]);
    const delegates = Object.fromEntries(TENANT_BUSINESS_MODELS.map((model) => [
      model, { findMany: model === 'product' ? productFindMany : findMany },
    ]));
    const tx = {
      ...delegates,
      tenant: { findUnique: jest.fn().mockResolvedValue({
        id: 'tenant-1', name: 'Global Trading', countryCode: 'GB', baseCurrency: 'GBP',
        createdAt: new Date('2026-10-20T00:00:00.000Z'),
      }) },
      documentSequence: { findMany: jest.fn().mockResolvedValue([]) },
      financePostingAccountMapping: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (client: typeof tx) => Promise<T>) => callback(tx)),
    };
    const service = new TenantRecordsExportService(prisma as never);
    const artifact = await service.create('tenant-1', 'export-1', new Date('2026-10-20T12:00:00.000Z'));

    try {
      const raw = await readFile(artifact.path, 'utf8');
      const body = JSON.parse(raw) as {
        kind: string;
        tables: { product: Array<{ reorderLevel: string }> };
        counts: Record<string, number>;
      };
      expect(body.kind).toBe('TENANT_BUSINESS_RECORDS');
      expect(body.tables.product[0]?.reorderLevel).toBe('12.34');
      expect(body.counts.product).toBe(1);
      expect(artifact.sizeBytes).toBe(Buffer.byteLength(raw, 'utf8'));
      expect(artifact.checksum).toBe(createHash('sha256').update(raw).digest('hex'));
      expect(productFindMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { tenantId: 'tenant-1' }, orderBy: { id: 'asc' },
      }));
      expect(findMany).toHaveBeenCalledTimes(TENANT_BUSINESS_MODELS.length - 1);
      expect(findMany.mock.calls.every(([args]: [{ where: { tenantId: string } }]) =>
        args.where.tenantId === 'tenant-1')).toBe(true);
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      }));
    } finally {
      await artifact.dispose();
    }
  });

  it('keeps the explicit export list tenant scoped in the Prisma schema', () => {
    for (const delegate of TENANT_BUSINESS_MODELS) {
      const model = Prisma.dmmf.datamodel.models.find((item) =>
        item.name === delegate[0]?.toUpperCase() + delegate.slice(1));
      expect(model?.fields.some((field) => field.name === 'tenantId')).toBe(true);
      expect(model?.fields.some((field) => field.name === 'id' && field.isId)).toBe(true);
    }
  });

  it('continues past the first 500 rows without omitting or repeating records', async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) => ({
      id: `id-${String(index).padStart(4, '0')}`, tenantId: 'tenant-1',
    }));
    const productFindMany = jest.fn()
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([{ id: 'id-0500', tenantId: 'tenant-1' }]);
    const empty = jest.fn().mockResolvedValue([]);
    const delegates = Object.fromEntries(TENANT_BUSINESS_MODELS.map((model) => [
      model, { findMany: model === 'product' ? productFindMany : empty },
    ]));
    const tx = {
      ...delegates,
      tenant: { findUnique: jest.fn().mockResolvedValue({ id: 'tenant-1' }) },
      documentSequence: { findMany: jest.fn().mockResolvedValue([]) },
      financePostingAccountMapping: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (client: typeof tx) => Promise<T>) => callback(tx)),
    };
    const artifact = await new TenantRecordsExportService(prisma as never)
      .create('tenant-1', 'export-1', new Date());
    try {
      const body = JSON.parse(await readFile(artifact.path, 'utf8')) as {
        tables: { product: Array<{ id: string }> }; counts: Record<string, number>;
      };
      expect(body.counts.product).toBe(501);
      expect(body.tables.product[500]?.id).toBe('id-0500');
      expect(productFindMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
        where: { tenantId: 'tenant-1' }, cursor: { id: 'id-0499' }, skip: 1,
      }));
    } finally {
      await artifact.dispose();
    }
  });
});
