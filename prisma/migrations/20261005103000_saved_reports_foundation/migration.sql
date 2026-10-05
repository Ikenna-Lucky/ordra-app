-- Saved report definitions for reusable tenant report views and future schedules.
CREATE TYPE "SavedReportKey" AS ENUM ('STOCK_AVAILABILITY', 'STOCK_VALUATION', 'SALES_CONTROL_SUMMARY', 'SALES_FULFILMENT_EXCEPTIONS', 'RECEIVABLES_AGING', 'PURCHASING_CONTROL_SUMMARY', 'PURCHASING_EXCEPTIONS', 'PAYABLES_AGING', 'TRIAL_BALANCE', 'ACCOUNT_LEDGER', 'CASH_NOT_RECONCILED', 'SHIPPED_NOT_INVOICED');
CREATE TYPE "SavedReportStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

CREATE TABLE "SavedReport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "reportKey" "SavedReportKey" NOT NULL,
    "filtersJson" JSONB NOT NULL DEFAULT '{}',
    "status" "SavedReportStatus" NOT NULL DEFAULT 'ACTIVE',
    "isShared" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedReport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SavedReport_tenantId_name_active_key" ON "SavedReport"("tenantId", "name") WHERE "status" = 'ACTIVE';
CREATE INDEX "SavedReport_tenantId_name_idx" ON "SavedReport"("tenantId", "name");
CREATE INDEX "SavedReport_tenantId_reportKey_status_createdAt_idx" ON "SavedReport"("tenantId", "reportKey", "status", "createdAt");
CREATE INDEX "SavedReport_tenantId_createdByUserId_status_idx" ON "SavedReport"("tenantId", "createdByUserId", "status");

ALTER TABLE "SavedReport" ADD CONSTRAINT "SavedReport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SavedReport" ADD CONSTRAINT "SavedReport_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
