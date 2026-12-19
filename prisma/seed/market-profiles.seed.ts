import { Prisma, PrismaClient } from '@prisma/client';

type MarketProfileSeed = {
  code: string;
  name: string;
  countryCode: string;
  defaultCurrency: string;
  defaultTimezone: string;
  defaultLocale: string;
  taxLabel: string;
  supportedCurrenciesJson: Prisma.InputJsonValue;
  paymentProvidersJson: Prisma.InputJsonValue;
  invoiceComplianceJson: Prisma.InputJsonValue;
};

export const MARKET_PROFILES: MarketProfileSeed[] = [
  {
    code: 'US',
    name: 'United States',
    countryCode: 'US',
    defaultCurrency: 'USD',
    defaultTimezone: 'America/New_York',
    defaultLocale: 'en-US',
    taxLabel: 'Sales tax',
    supportedCurrenciesJson: ['USD'],
    paymentProvidersJson: ['STRIPE'],
    invoiceComplianceJson: {
      requiresTaxIdentifier: false,
      requiresCustomerTaxIdentifier: false,
      requiresEInvoicing: false,
      invoiceValidation: { required: false, mode: 'NONE', provider: null },
    },
  },
];

export async function seedMarketProfiles(prisma: PrismaClient | Prisma.TransactionClient) {
  for (const profile of MARKET_PROFILES) {
    await prisma.marketProfile.upsert({
      where: { code: profile.code },
      update: {
        ...profile,
        isActive: true,
      },
      create: {
        ...profile,
        isActive: true,
      },
    });
  }
}
