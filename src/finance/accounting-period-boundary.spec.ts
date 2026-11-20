import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { FinanceService } from './finance.service';

describe('Accounting period end-date coverage', () => {
  const day = new Date('2026-10-17T00:00:00.000Z');
  const service = new FinanceService({} as PrismaService);
  const tx = {
    accountingPeriod: {
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: {
            tenantId: string;
            status: { in: string[] };
            periodStart: { lte: Date };
            periodEnd: { gte: Date };
          };
        }) =>
          Promise.resolve(
            where.tenantId === 'test-tenant' &&
              where.status.in.includes('OPEN') &&
              day <= where.periodStart.lte &&
              day >= where.periodEnd.gte
              ? { id: 'period', status: 'OPEN' }
              : null,
          ),
      ),
    },
  } as unknown as Prisma.TransactionClient;

  it.each(['2026-10-17T00:00:00.000Z', '2026-10-17T14:30:00.000Z', '2026-10-17T23:59:59.999Z'])(
    'accepts %s within a one-day period',
    async (date) => {
      await expect(
        service['findOpenPeriodForDate']({ tenantId: 'test-tenant' }, new Date(date), tx),
      ).resolves.toMatchObject({ id: 'period' });
    },
  );
  it.each(['2026-10-16T23:59:59.999Z', '2026-10-18T00:00:00.000Z'])(
    'rejects %s outside the period',
    async (date) => {
      await expect(
        service['findOpenPeriodForDate']({ tenantId: 'test-tenant' }, new Date(date), tx),
      ).rejects.toThrow('No open accounting period');
    },
  );
});
