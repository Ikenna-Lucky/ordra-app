import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { PrismaService } from '../database/prisma.service';
import { TenantsService } from './tenants.service';

describe('tenant market setup', () => {
  it('exposes only active backend market profiles and their provider choices', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        code: 'US', name: 'United States', countryCode: 'US',
        defaultCurrency: 'USD', defaultTimezone: 'America/New_York',
        defaultLocale: 'en-US', taxLabel: 'Sales tax',
        paymentProvidersJson: ['stripe', 'STRIPE'],
      },
    ]);
    const service = new TenantsService(
      { marketProfile: { findMany } } as unknown as PrismaService,
      {} as AuditService,
      {} as PasswordService,
    );

    await expect(service.listMarketProfiles()).resolves.toEqual([
      {
        code: 'US', name: 'United States', countryCode: 'US',
        defaultCurrency: 'USD', defaultTimezone: 'America/New_York',
        defaultLocale: 'en-US', taxLabel: 'Sales tax',
        paymentProviders: ['STRIPE'],
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { isActive: true, defaultCurrency: 'USD' },
      orderBy: { name: 'asc' },
    }));
  });

  it('refuses a market change after operational records exist', async () => {
    const count = jest.fn().mockResolvedValue(0);
    const upsert = jest.fn();
    const tx = {
      tenantMarketSettings: {
        findUnique: jest.fn().mockResolvedValue({
          marketProfile: { code: 'NG' }, countryCode: 'NG',
          baseCurrency: 'NGN', enabledPaymentProvidersJson: ['PAYSTACK'],
        }),
        upsert,
      },
      tenant: { findUnique: jest.fn().mockResolvedValue({
        countryCode: 'NG', baseCurrency: 'NGN', marketProfile: { code: 'NG' },
      }) },
      marketProfile: { findUnique: jest.fn().mockResolvedValue({
        id: 'market-us', code: 'US', countryCode: 'US', defaultCurrency: 'USD', isActive: true,
        supportedCurrenciesJson: ['USD'], paymentProvidersJson: ['STRIPE'],
      }) },
      product: { count: jest.fn().mockResolvedValue(1) },
      priceList: { count }, taxCode: { count }, accountingPeriod: { count },
      stockBalance: { count }, salesOrder: { count }, purchaseOrder: { count },
      invoice: { count }, supplierBill: { count }, journal: { count },
      bankAccount: { count },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new TenantsService(prisma, {} as AuditService, {} as PasswordService);

    await expect(service.updateMarketSettings(
      { tenantId: 'tenant-a', userId: 'user-a' },
      { marketCode: 'US', countryCode: 'US', baseCurrency: 'USD', enabledPaymentProviders: ['STRIPE'] },
    )).rejects.toThrow('Market, country and base currency cannot be changed');
    expect(upsert).not.toHaveBeenCalled();
  });

  it('uses the new market defaults instead of carrying old compliance rules', async () => {
    const market = {
      id: 'market-us', code: 'US', name: 'United States', countryCode: 'US',
      defaultCurrency: 'USD', defaultTimezone: 'America/New_York',
      defaultLocale: 'en-US', taxLabel: 'Sales tax', isActive: true,
      supportedCurrenciesJson: ['USD'], paymentProvidersJson: ['STRIPE'],
      invoiceComplianceJson: { requiresTaxIdentifier: false },
    };
    const upsert = jest.fn().mockResolvedValue({
      id: 'settings-id', tenantId: 'tenant-a', marketProfileId: market.id,
      marketProfile: market, countryCode: 'US', baseCurrency: 'USD',
      timezone: market.defaultTimezone, locale: market.defaultLocale,
      taxLabel: market.taxLabel, supportedCurrenciesJson: ['USD'],
      enabledPaymentProvidersJson: ['STRIPE'],
      invoiceComplianceJson: market.invoiceComplianceJson,
      createdAt: new Date(), updatedAt: new Date(),
    });
    const count = jest.fn().mockResolvedValue(0);
    const tx = {
      tenantMarketSettings: {
        findUnique: jest.fn().mockResolvedValue({
          marketProfile: { code: 'NG' }, countryCode: 'NG', baseCurrency: 'NGN',
          timezone: 'Africa/Lagos', locale: 'en-NG', taxLabel: 'VAT',
          enabledPaymentProvidersJson: ['PAYSTACK'],
          invoiceComplianceJson: { requiresTaxIdentifier: true },
        }),
        upsert,
      },
      tenant: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'tenant-a', countryCode: 'NG', baseCurrency: 'NGN',
          marketProfile: { code: 'NG' },
        }),
        update: jest.fn(),
      },
      marketProfile: { findUnique: jest.fn().mockResolvedValue(market) },
      product: { count }, priceList: { count }, taxCode: { count },
      accountingPeriod: { count }, stockBalance: { count }, salesOrder: { count },
      purchaseOrder: { count }, invoice: { count }, supplierBill: { count },
      journal: { count }, bankAccount: { count },
      auditEvent: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new TenantsService(prisma, {} as AuditService, {} as PasswordService);

    await service.updateMarketSettings(
      { tenantId: 'tenant-a', userId: 'user-a' },
      { marketCode: 'US' },
    );

    const calls = upsert.mock.calls as unknown as Array<[{ update: Record<string, unknown> }]>;
    const update = calls[0][0].update;
    expect(update).toMatchObject({
      countryCode: 'US', baseCurrency: 'USD', timezone: 'America/New_York',
      locale: 'en-US', taxLabel: 'Sales tax',
      enabledPaymentProvidersJson: ['STRIPE'],
      invoiceComplianceJson: { requiresTaxIdentifier: false },
    });
  });
});
