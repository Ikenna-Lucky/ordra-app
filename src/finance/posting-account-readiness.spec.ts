import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { FinanceService } from './finance.service';

describe('Finance posting account readiness', () => {
  it('reports tenant-scoped missing, inactive, header and wrong-type accounts', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { code: '1100', accountType: AccountType.ASSET, isActive: true, isPosting: true },
      { code: '2000', accountType: AccountType.LIABILITY, isActive: false, isPosting: true },
      { code: '4000', accountType: AccountType.INCOME, isActive: true, isPosting: false },
      { code: '5000', accountType: AccountType.ASSET, isActive: true, isPosting: true },
    ]);
    const service = new FinanceService({ chartAccount: { findMany } } as unknown as PrismaService);

    const result = await service.listPostingAccountReadiness({ tenantId: 'tenant-a' });

    const call = findMany.mock.calls[0] as unknown as [{ where: { tenantId: string } }];
    expect(call[0].where.tenantId).toBe('tenant-a');
    expect(Object.fromEntries(result.map(({ code, status }) => [code, status]))).toMatchObject({
      '1000': 'MISSING',
      '1100': 'READY',
      '2000': 'INACTIVE',
      '4000': 'NOT_POSTING',
      '5000': 'WRONG_TYPE',
    });
  });

  it('rejects a posting account with the right code and wrong type', async () => {
    const service = new FinanceService({} as PrismaService);
    const tx = {
      chartAccount: {
        findFirst: jest.fn().mockResolvedValue({ code: '4000', accountType: AccountType.ASSET }),
      },
    } as unknown as Prisma.TransactionClient;

    await expect(service['findPostingAccountByCode'](
      { tenantId: 'tenant-a' }, '4000', 'Missing revenue account.', tx,
    )).rejects.toThrow('Account 4000 must have type INCOME');
  });
});
