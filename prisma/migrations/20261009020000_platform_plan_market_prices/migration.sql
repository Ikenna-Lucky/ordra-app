-- CreateTable
CREATE TABLE "PlatformPlanMarketPrice" (
    "id" TEXT NOT NULL,
    "platformPlanId" TEXT NOT NULL,
    "marketProfileId" TEXT NOT NULL,
    "priceMinor" INTEGER NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformPlanMarketPrice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformPlanMarketPrice_platformPlanId_marketProfileId_key" ON "PlatformPlanMarketPrice"("platformPlanId", "marketProfileId");

-- CreateIndex
CREATE INDEX "PlatformPlanMarketPrice_marketProfileId_isActive_idx" ON "PlatformPlanMarketPrice"("marketProfileId", "isActive");

-- CreateIndex
CREATE INDEX "PlatformPlanMarketPrice_currencyCode_isActive_idx" ON "PlatformPlanMarketPrice"("currencyCode", "isActive");

-- AddForeignKey
ALTER TABLE "PlatformPlanMarketPrice" ADD CONSTRAINT "PlatformPlanMarketPrice_platformPlanId_fkey" FOREIGN KEY ("platformPlanId") REFERENCES "PlatformPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformPlanMarketPrice" ADD CONSTRAINT "PlatformPlanMarketPrice_marketProfileId_fkey" FOREIGN KEY ("marketProfileId") REFERENCES "MarketProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill existing plan prices for markets whose default currency matches the legacy plan currency.
INSERT INTO "PlatformPlanMarketPrice" (
    "id",
    "platformPlanId",
    "marketProfileId",
    "priceMinor",
    "currencyCode",
    "isActive",
    "createdAt",
    "updatedAt"
)
SELECT
    'plan_market_price_' || p."id" || '_' || mp."id",
    p."id",
    mp."id",
    COALESCE(p."priceMinor", 0),
    p."currencyCode",
    p."status" = 'ACTIVE',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "PlatformPlan" p
JOIN "MarketProfile" mp ON mp."defaultCurrency" = p."currencyCode"
ON CONFLICT ("platformPlanId", "marketProfileId") DO NOTHING;
