import { Prisma } from '@prisma/client';
import { nextDocumentReference } from './document-sequences';

describe('document reference allocation', () => {
  it('allocates increasing tenant-owned numbers and skips a legacy collision', async () => {
    let nextValue = 1;
    const upsert = jest.fn().mockImplementation(() => {
      nextValue += 1;
      return Promise.resolve({ prefix: 'SO-', padding: 6, nextValue });
    });
    const tx = {
      documentSequence: {
        upsert,
      },
      salesOrder: {
        findUnique: jest.fn().mockImplementation(({ where }: { where: { tenantId_reference: { reference: string } } }) =>
          Promise.resolve(where.tenantId_reference.reference === 'SO-000001' ? { id: 'legacy-order' } : null),
        ),
      },
    } as unknown as Prisma.TransactionClient;

    await expect(nextDocumentReference(tx, 'tenant-a', 'SALES_ORDER')).resolves.toBe('SO-000002');
    await expect(nextDocumentReference(tx, 'tenant-a', 'SALES_ORDER')).resolves.toBe('SO-000003');
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId_documentType: { tenantId: 'tenant-a', documentType: 'SALES_ORDER' } },
    }));
  });
});
