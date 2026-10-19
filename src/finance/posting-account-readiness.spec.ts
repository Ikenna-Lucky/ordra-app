import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { FinanceService } from './finance.service';

describe('Finance posting account readiness', () => {
  it('reports tenant-scoped missing, inactive, header and wrong-type accounts', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { role: 'ACCOUNTS_RECEIVABLE', account: { id: 'ar', code: 'AR', accountType: AccountType.ASSET, isActive: true, isPosting: true } },
      { role: 'ACCOUNTS_PAYABLE', account: { id: 'ap', code: 'AP', accountType: AccountType.LIABILITY, isActive: false, isPosting: true } },
      { role: 'SALES_REVENUE', account: { id: 'rev', code: 'REV', accountType: AccountType.INCOME, isActive: true, isPosting: false } },
      { role: 'PURCHASES_EXPENSE', account: { id: 'purch', code: 'PURCH', accountType: AccountType.ASSET, isActive: true, isPosting: true } },
    ]);
    const service = new FinanceService({ financePostingAccountMapping: { findMany } } as unknown as PrismaService);

    const result = await service.listPostingAccountReadiness({ tenantId: 'tenant-a' });

    const call = findMany.mock.calls[0] as unknown as [{ where: { tenantId: string } }];
    expect(call[0].where.tenantId).toBe('tenant-a');
    expect(Object.fromEntries(result.map(({ role, status }) => [role, status]))).toMatchObject({
      CASH_BANK: 'UNMAPPED',
      ACCOUNTS_RECEIVABLE: 'READY',
      ACCOUNTS_PAYABLE: 'INACTIVE',
      SALES_REVENUE: 'NOT_POSTING',
      PURCHASES_EXPENSE: 'WRONG_TYPE',
    });
    expect(result.find((entry) => entry.role === 'ACCOUNTS_RECEIVABLE')?.accountCode).toBe('AR');
  });

  it('rejects a mapped posting account with the wrong type', async () => {
    const service = new FinanceService({} as PrismaService);
    const tx = {
      financePostingAccountMapping: {
        findUnique: jest.fn().mockResolvedValue({ account: { tenantId: 'tenant-a', isActive: true, isPosting: true, accountType: AccountType.ASSET } }),
      },
    } as unknown as Prisma.TransactionClient;

    await expect(service['findPostingAccount'](
      { tenantId: 'tenant-a' }, 'SALES_REVENUE', tx,
    )).rejects.toThrow('Sales revenue must use a INCOME account');
  });

  it('uses a mapped account with a tenant-specific code for posting', async () => {
    const account = {
      id: 'ar-id', tenantId: 'tenant-a', code: 'DEBTORS-01',
      isActive: true, isPosting: true, accountType: AccountType.ASSET,
    };
    const findUnique = jest.fn().mockResolvedValue({ account });
    const service = new FinanceService({} as PrismaService);
    const tx = { financePostingAccountMapping: { findUnique } } as unknown as Prisma.TransactionClient;

    await expect(service['findPostingAccount'](
      { tenantId: 'tenant-a' }, 'ACCOUNTS_RECEIVABLE', tx,
    )).resolves.toBe(account);
    const call = findUnique.mock.calls[0] as unknown as [{ where: { tenantId_role: { tenantId: string; role: string } } }];
    expect(call[0].where.tenantId_role).toEqual({ tenantId: 'tenant-a', role: 'ACCOUNTS_RECEIVABLE' });
  });

  it('rejects another tenant’s account before saving a mapping', async () => {
    const tx = {
      chartAccount: { findFirst: jest.fn().mockResolvedValue(null) },
      financePostingAccountMapping: { upsert: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new FinanceService(prisma);

    await expect(service.setPostingAccount(
      { tenantId: 'tenant-a', userId: 'admin' },
      'ACCOUNTS_RECEIVABLE',
      { accountId: '00000000-0000-4000-8000-000000000001' },
    )).rejects.toThrow('Choose an active posting account in this workspace');
    expect(tx.chartAccount.findFirst).toHaveBeenCalledWith({
      where: { id: '00000000-0000-4000-8000-000000000001', tenantId: 'tenant-a' },
    });
    expect(tx.financePostingAccountMapping.upsert).not.toHaveBeenCalled();
  });
});
