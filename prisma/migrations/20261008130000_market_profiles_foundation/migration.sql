CREATE TABLE "MarketProfile" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "defaultCurrency" TEXT NOT NULL,
    "defaultTimezone" TEXT NOT NULL,
    "defaultLocale" TEXT NOT NULL,
    "taxLabel" TEXT,
    "supportedCurrenciesJson" JSONB NOT NULL DEFAULT '[]',
    "paymentProvidersJson" JSONB NOT NULL DEFAULT '[]',
    "invoiceComplianceJson" JSONB NOT NULL DEFAULT '{}',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketProfile_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Tenant" ADD COLUMN "marketProfileId" TEXT;

CREATE UNIQUE INDEX "MarketProfile_code_key" ON "MarketProfile"("code");
CREATE INDEX "MarketProfile_countryCode_isActive_idx" ON "MarketProfile"("countryCode", "isActive");
CREATE INDEX "MarketProfile_defaultCurrency_isActive_idx" ON "MarketProfile"("defaultCurrency", "isActive");
CREATE INDEX "Tenant_marketProfileId_idx" ON "Tenant"("marketProfileId");

ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_marketProfileId_fkey" FOREIGN KEY ("marketProfileId") REFERENCES "MarketProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "MarketProfile" (
    "id",
    "code",
    "name",
    "countryCode",
    "defaultCurrency",
    "defaultTimezone",
    "defaultLocale",
    "taxLabel",
    "supportedCurrenciesJson",
    "paymentProvidersJson",
    "invoiceComplianceJson",
    "updatedAt"
) VALUES
    (
        'market_ng',
        'NG',
        'Nigeria',
        'NG',
        'NGN',
        'Africa/Lagos',
        'en-NG',
        'VAT',
        '["NGN"]',
        '["PAYSTACK","STRIPE"]',
        '{"requiresTaxIdentifier":false,"requiresCustomerTaxIdentifier":false,"requiresEInvoicing":false,"invoiceValidation":{"required":false,"mode":"NONE","provider":null}}',
        CURRENT_TIMESTAMP
    ),
    (
        'market_us',
        'US',
        'United States',
        'US',
        'USD',
        'America/New_York',
        'en-US',
        'Sales tax',
        '["USD"]',
        '["STRIPE"]',
        '{"requiresTaxIdentifier":false,"requiresCustomerTaxIdentifier":false,"requiresEInvoicing":false,"invoiceValidation":{"required":false,"mode":"NONE","provider":null}}',
        CURRENT_TIMESTAMP
    ),
    (
        'market_gb',
        'GB',
        'United Kingdom',
        'GB',
        'GBP',
        'Europe/London',
        'en-GB',
        'VAT',
        '["GBP"]',
        '["STRIPE"]',
        '{"requiresTaxIdentifier":false,"requiresCustomerTaxIdentifier":false,"requiresEInvoicing":false,"invoiceValidation":{"required":false,"mode":"NONE","provider":null}}',
        CURRENT_TIMESTAMP
    ),
    (
        'market_eu',
        'EU',
        'European Union',
        'EU',
        'EUR',
        'Europe/Brussels',
        'en-150',
        'VAT',
        '["EUR"]',
        '["STRIPE"]',
        '{"requiresTaxIdentifier":true,"requiresCustomerTaxIdentifier":true,"requiresEInvoicing":false,"invoiceValidation":{"required":false,"mode":"NONE","provider":null}}',
        CURRENT_TIMESTAMP
    );

UPDATE "Tenant"
SET "marketProfileId" = (
    SELECT "id"
    FROM "MarketProfile"
    WHERE "MarketProfile"."code" = 'NG'
    LIMIT 1
)
WHERE "countryCode" = 'NG' AND "baseCurrency" = 'NGN';
