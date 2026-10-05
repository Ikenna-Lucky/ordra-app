-- Platform billing foundation for plans, tenant subscriptions and platform invoices.
CREATE TYPE "PlatformPlanStatus" AS ENUM ('ACTIVE', 'RETIRED');
CREATE TYPE "TenantSubscriptionStatus" AS ENUM ('TRIAL', 'ACTIVE', 'PAST_DUE', 'READ_ONLY', 'CANCELLED');
CREATE TYPE "PlatformInvoiceStatus" AS ENUM ('ISSUED', 'EVIDENCE_SUBMITTED', 'CONFIRMED_PAID', 'OVERDUE', 'CANCELLED');

CREATE TABLE "PlatformPlan" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "PlatformPlanStatus" NOT NULL DEFAULT 'ACTIVE',
    "limitsJson" JSONB NOT NULL DEFAULT '{}',
    "priceMinor" INTEGER,
    "currencyCode" TEXT NOT NULL DEFAULT 'NGN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformPlan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TenantSubscription" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "platformPlanId" TEXT NOT NULL,
    "status" "TenantSubscriptionStatus" NOT NULL DEFAULT 'TRIAL',
    "currentPeriodStart" TIMESTAMP(3) NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
    "graceUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantSubscription_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PlatformSubscriptionInvoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currencyCode" TEXT NOT NULL DEFAULT 'NGN',
    "status" "PlatformInvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "dueDate" TIMESTAMP(3) NOT NULL,
    "confirmedPaidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSubscriptionInvoice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlatformPlan_code_key" ON "PlatformPlan"("code");
CREATE INDEX "PlatformPlan_status_idx" ON "PlatformPlan"("status");
CREATE INDEX "TenantSubscription_tenantId_status_currentPeriodEnd_idx" ON "TenantSubscription"("tenantId", "status", "currentPeriodEnd");
CREATE INDEX "TenantSubscription_platformPlanId_status_idx" ON "TenantSubscription"("platformPlanId", "status");
CREATE UNIQUE INDEX "PlatformSubscriptionInvoice_tenantId_reference_key" ON "PlatformSubscriptionInvoice"("tenantId", "reference");
CREATE INDEX "PlatformSubscriptionInvoice_tenantId_status_dueDate_idx" ON "PlatformSubscriptionInvoice"("tenantId", "status", "dueDate");

ALTER TABLE "TenantSubscription" ADD CONSTRAINT "TenantSubscription_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TenantSubscription" ADD CONSTRAINT "TenantSubscription_platformPlanId_fkey" FOREIGN KEY ("platformPlanId") REFERENCES "PlatformPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlatformSubscriptionInvoice" ADD CONSTRAINT "PlatformSubscriptionInvoice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
