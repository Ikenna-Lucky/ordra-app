import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { TenantsService } from './tenants.service';

const context = { tenantId: 'tenant-a', userId: 'admin-a' } as TenantContext;

describe('tenant document sequence settings', () => {
  it('does not allow the next number to move backwards', async () => {
    const tx = {
      documentSequence: {
        upsert: jest.fn().mockResolvedValue({ prefix: 'INV-', padding: 6, nextValue: 37 }),
        update: jest.fn(),
      },
      auditEvent: { create: jest.fn() },
    };
    const prisma = { $transaction: (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx) } as unknown as PrismaService;
    const service = new TenantsService(prisma, {} as AuditService, {} as PasswordService);

    await expect(service.updateDocumentSequence(context, 'INVOICE', { nextValue: 36 }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(tx.documentSequence.update).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it('updates only its tenant sequence and writes the change to audit history', async () => {
    const tx = {
      documentSequence: {
        upsert: jest.fn().mockResolvedValue({ prefix: 'INV-', padding: 6, nextValue: 37 }),
        update: jest.fn().mockResolvedValue({ prefix: 'BIZ-INV-', padding: 7, nextValue: 40 }),
      },
      auditEvent: { create: jest.fn() },
    };
    const prisma = { $transaction: (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx) } as unknown as PrismaService;
    const service = new TenantsService(prisma, {} as AuditService, {} as PasswordService);

    const result = await service.updateDocumentSequence(context, 'INVOICE', {
      prefix: 'BIZ-INV-', padding: 7, nextValue: 40,
    });
    expect(result.nextReference).toBe('BIZ-INV-0000040');
    expect(tx.documentSequence.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId_documentType: { tenantId: 'tenant-a', documentType: 'INVOICE' } },
    }));
    expect(tx.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ tenantId: 'tenant-a', userId: 'admin-a', action: 'DOCUMENT_SEQUENCE_UPDATED' }) as unknown,
    }));
  });
});
