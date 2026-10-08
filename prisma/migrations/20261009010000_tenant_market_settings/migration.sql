-- CreateTable
CREATE TABLE "TenantMarketSettings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "marketProfileId" TEXT,
    "countryCode" TEXT NOT NULL,
    "baseCurrency" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "taxLabel" TEXT,
    "supportedCurrenciesJson" JSONB NOT NULL DEFAULT '[]',
    "enabledPaymentProvidersJson" JSONB NOT NULL DEFAULT '[]',
    "invoiceComplianceJson" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantMarketSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TenantMarketSettings_tenantId_key" ON "TenantMarketSettings"("tenantId");

-- CreateIndex
CREATE INDEX "TenantMarketSettings_tenantId_countryCode_idx" ON "TenantMarketSettings"("tenantId", "countryCode");

-- CreateIndex
CREATE INDEX "TenantMarketSettings_marketProfileId_idx" ON "TenantMarketSettings"("marketProfileId");

-- CreateIndex
CREATE INDEX "TenantMarketSettings_baseCurrency_idx" ON "TenantMarketSettings"("baseCurrency");

-- AddForeignKey
ALTER TABLE "TenantMarketSettings" ADD CONSTRAINT "TenantMarketSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantMarketSettings" ADD CONSTRAINT "TenantMarketSettings_marketProfileId_fkey" FOREIGN KEY ("marketProfileId") REFERENCES "MarketProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill tenant market settings from assigned market profiles, falling back to tenant country/currency.
INSERT INTO "TenantMarketSettings" (
    "id",
    "tenantId",
    "marketProfileId",
    "countryCode",
    "baseCurrency",
    "timezone",
    "locale",
    "taxLabel",
    "supportedCurrenciesJson",
    "enabledPaymentProvidersJson",
    "invoiceComplianceJson",
    "createdAt",
    "updatedAt"
)
SELECT
    'tenant_market_settings_' || t."id",
    t."id",
    mp."id",
    COALESCE(t."countryCode", mp."countryCode", 'NG'),
    COALESCE(t."baseCurrency", mp."defaultCurrency", 'NGN'),
    COALESCE(mp."defaultTimezone", 'Africa/Lagos'),
    COALESCE(mp."defaultLocale", 'en-NG'),
    mp."taxLabel",
    COALESCE(mp."supportedCurrenciesJson", jsonb_build_array(COALESCE(t."baseCurrency", 'NGN'))),
    COALESCE(mp."paymentProvidersJson", '[]'::jsonb),
    COALESCE(mp."invoiceComplianceJson", '{}'::jsonb),
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Tenant" t
LEFT JOIN "MarketProfile" mp ON mp."id" = t."marketProfileId"
ON CONFLICT ("tenantId") DO NOTHING;
