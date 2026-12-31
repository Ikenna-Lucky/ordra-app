import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../src/audit/audit.service';
import { PasswordService } from '../src/auth/password.service';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { OperationsService } from '../src/operations/operations.service';
import { TenantsService } from '../src/tenants/tenants.service';
import { seedInvitedBetaPlan } from '../prisma/seed/invited-beta-plan.seed';
import { seedMarketProfiles } from '../prisma/seed/market-profiles.seed';
import { administrationFixture } from './administration-fixture';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Ready-made accounts and periods (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let finance: FinanceService;

  beforeAll(async () => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    finance = new FinanceService(prisma as PrismaService);
    await seedMarketProfiles(prisma);
    await seedInvitedBetaPlan(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  // A workspace made before this feature, with no accounts and no periods.
  async function oldWorkspace() {
    const tenant = await prisma.tenant.create({
      data: { name: 'Finance setup QA', slug: randomUUID() },
    });
    return (await administrationFixture(prisma, tenant.id)).context;
  }
  const accounts = (tenantId: string) =>
    prisma.chartAccount.findMany({ where: { tenantId }, orderBy: { code: 'asc' } });
  const periods = (tenantId: string) =>
    prisma.accountingPeriod.findMany({ where: { tenantId }, orderBy: { periodStart: 'asc' } });
  const setup = async (context: { tenantId: string; userId: string }) =>
    (await new OperationsService(prisma as PrismaService, {} as never).getUsageSummary(context))
      .finance;
  const notReady = async (context: { tenantId: string }) =>
    (await finance.listPostingAccountReadiness(context))
      .filter(({ status }) => status !== 'READY')
      .map(({ role }) => role);

  it('gives a new workspace its accounts, ready for the first invoice', async () => {
    const db = prisma as PrismaService;
    const slug = randomUUID();
    const { tenant, admin } = await new TenantsService(
      db,
      new AuditService(db),
      new PasswordService(),
    ).provisionTenant({
      tenantName: 'Finance setup QA',
      tenantSlug: slug,
      adminEmail: `${slug}@finance.test`,
      adminDisplayName: 'QA',
      adminPassword: 'finance-setup-qa-password',
    });
    const context = { tenantId: tenant.id, userId: admin.id };

    expect(await accounts(tenant.id)).toHaveLength(17);
    expect(await notReady(context)).toEqual([]);
    expect(await periods(tenant.id)).toHaveLength(0);

    await finance.createAccountingYear(context, { startMonth: 1 });
    const invoice = {
      id: randomUUID(),
      tenantId: tenant.id,
      reference: 'INV-QA',
      customerId: (
        await prisma.partner.create({
          data: { tenantId: tenant.id, partnerType: 'CUSTOMER', name: 'QA' },
        })
      ).id,
      invoiceDate: new Date(),
      subtotalMinor: 1000,
      taxTotalMinor: 0,
      grandTotalMinor: 1000,
    };
    await expect(
      prisma.$transaction((tx) => finance.createPostedInvoiceJournal(context, invoice, tx)),
    ).resolves.toMatchObject({ status: 'POSTED' });
  });

  it('adds the accounts to an older workspace, only once', async () => {
    const context = await oldWorkspace();
    expect(await setup(context)).toMatchObject({ accountsReady: false, currentPeriodOpen: false });
    expect(await finance.addStandardAccounts(context)).toEqual({
      accountsAdded: 17,
      rolesConnected: 8,
    });
    expect(await finance.addStandardAccounts(context)).toEqual({
      accountsAdded: 0,
      rolesConnected: 0,
    });
    expect(await notReady(context)).toEqual([]);
    expect(await setup(context)).toMatchObject({ accountsReady: true });
    expect(
      await prisma.auditEvent.count({
        where: { tenantId: context.tenantId, action: 'STANDARD_ACCOUNTS_ADDED' },
      }),
    ).toBe(1);
  });

  it('keeps the accounts a business already has', async () => {
    const context = await oldWorkspace();
    const { tenantId } = context;
    const [ownBank, ownSales] = await Promise.all([
      prisma.chartAccount.create({
        data: { tenantId, code: '1010', name: 'My bank', accountType: 'ASSET' },
      }),
      prisma.chartAccount.create({
        data: { tenantId, code: '4000', name: 'My sales', accountType: 'INCOME' },
      }),
      // This code is taken by a different kind of account, so it must not be connected.
      prisma.chartAccount.create({
        data: { tenantId, code: '2100', name: 'My loan costs', accountType: 'EXPENSE' },
      }),
    ]);
    await prisma.financePostingAccountMapping.create({
      data: { tenantId, role: 'CASH_BANK', accountId: ownBank.id },
    });

    await finance.addStandardAccounts(context);

    const all = await accounts(tenantId);
    expect(all.find(({ code }) => code === '1000')).toBeUndefined();
    expect(all.find(({ code }) => code === '4000')).toMatchObject({ name: 'My sales' });
    expect(await notReady(context)).toEqual(['TAX_PAYABLE']);
    const links = await prisma.financePostingAccountMapping.findMany({ where: { tenantId } });
    const linkedTo = (role: string) => links.find((link) => link.role === role)?.accountId;
    expect(linkedTo('CASH_BANK')).toBe(ownBank.id);
    expect(linkedTo('SALES_REVENUE')).toBe(ownSales.id);
  });

  it('creates this financial year, then the next one', async () => {
    const context = await oldWorkspace();
    await expect(finance.createAccountingYear(context, {})).rejects.toMatchObject({ status: 400 });

    const thisMonth = new Date().getUTCMonth() + 1;
    expect(await finance.createAccountingYear(context, { startMonth: thisMonth })).toEqual({
      periodsAdded: 12,
    });
    expect(await setup(context)).toMatchObject({ currentPeriodOpen: true });
    const today = new Date();
    const [first] = await periods(context.tenantId);
    expect(first.periodStart.getTime()).toBeLessThanOrEqual(today.getTime());
    expect(first.periodStart.getUTCMonth()).toBe(thisMonth - 1);

    // The year ends less than 12 months from now, so the next one can be added. Only one.
    await finance.createAccountingYear(context, {});
    await expect(finance.createAccountingYear(context, {})).rejects.toMatchObject({ status: 400 });
    const all = await periods(context.tenantId);
    expect(all).toHaveLength(24);
    for (let i = 1; i < all.length; i++)
      expect(all[i].periodStart.getTime() - all[i - 1].periodEnd.getTime()).toBe(86_400_000);
  });

  it('carries on after a period the business made itself', async () => {
    const context = await oldWorkspace();
    const year = new Date().getUTCFullYear();
    await finance.createAccountingPeriod(context, {
      name: 'My year',
      periodStart: `${year}-01-01`,
      periodEnd: `${year}-12-31`,
    });
    await finance.createAccountingYear(context, {});
    const all = await periods(context.tenantId);
    expect(all).toHaveLength(13);
    expect(all[1].name).toBe(`January ${year + 1}`);
  });

  it('creates one year when the button is pressed twice', async () => {
    const context = await oldWorkspace();
    await Promise.allSettled([
      finance.createAccountingYear(context, { startMonth: 1 }),
      finance.createAccountingYear(context, { startMonth: 7 }),
    ]);
    expect(await periods(context.tenantId)).toHaveLength(12);
  });
});
