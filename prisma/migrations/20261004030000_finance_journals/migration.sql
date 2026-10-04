-- CreateEnum
CREATE TYPE "AccountingPeriodStatus" AS ENUM ('OPEN', 'CLOSING', 'LOCKED', 'REOPENED');

-- CreateEnum
CREATE TYPE "JournalType" AS ENUM ('AUTOMATIC', 'MANUAL', 'REVERSAL', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "JournalStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'POSTED', 'REVERSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "JournalSourceType" AS ENUM ('INVOICE', 'RECEIPT', 'DISPATCH', 'BILL', 'PAYMENT', 'STOCK_ADJUSTMENT', 'MANUAL');

-- CreateTable
CREATE TABLE "AccountingPeriod" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "status" "AccountingPeriodStatus" NOT NULL DEFAULT 'OPEN',
    "lockedAt" TIMESTAMP(3),
    "lockedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AccountingPeriod_period_order_check" CHECK ("periodEnd" >= "periodStart")
);

-- CreateTable
CREATE TABLE "Journal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "journalType" "JournalType" NOT NULL DEFAULT 'MANUAL',
    "status" "JournalStatus" NOT NULL DEFAULT 'DRAFT',
    "sourceType" "JournalSourceType" NOT NULL DEFAULT 'MANUAL',
    "sourceId" TEXT,
    "journalDate" TIMESTAMP(3) NOT NULL,
    "periodId" TEXT NOT NULL,
    "postedAt" TIMESTAMP(3),
    "postedByUserId" TEXT,
    "reversalOfJournalId" TEXT,
    "memo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Journal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "journalId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "debitMinor" INTEGER NOT NULL DEFAULT 0,
    "creditMinor" INTEGER NOT NULL DEFAULT 0,
    "partnerId" TEXT,
    "productId" TEXT,
    "memo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "JournalLine_amount_non_negative_check" CHECK ("debitMinor" >= 0 AND "creditMinor" >= 0),
    CONSTRAINT "JournalLine_single_sided_check" CHECK (NOT ("debitMinor" > 0 AND "creditMinor" > 0)),
    CONSTRAINT "JournalLine_non_zero_check" CHECK (("debitMinor" + "creditMinor") > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "AccountingPeriod_tenantId_name_key" ON "AccountingPeriod"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "AccountingPeriod_tenantId_periodStart_periodEnd_key" ON "AccountingPeriod"("tenantId", "periodStart", "periodEnd");

-- CreateIndex
CREATE INDEX "AccountingPeriod_tenantId_status_periodStart_idx" ON "AccountingPeriod"("tenantId", "status", "periodStart");

-- CreateIndex
CREATE INDEX "AccountingPeriod_tenantId_periodEnd_idx" ON "AccountingPeriod"("tenantId", "periodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "Journal_tenantId_reference_key" ON "Journal"("tenantId", "reference");

-- CreateIndex
CREATE INDEX "Journal_tenantId_status_journalDate_idx" ON "Journal"("tenantId", "status", "journalDate");

-- CreateIndex
CREATE INDEX "Journal_tenantId_periodId_idx" ON "Journal"("tenantId", "periodId");

-- CreateIndex
CREATE INDEX "Journal_tenantId_sourceType_sourceId_idx" ON "Journal"("tenantId", "sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "Journal_tenantId_reversalOfJournalId_idx" ON "Journal"("tenantId", "reversalOfJournalId");

-- CreateIndex
CREATE INDEX "JournalLine_tenantId_journalId_idx" ON "JournalLine"("tenantId", "journalId");

-- CreateIndex
CREATE INDEX "JournalLine_tenantId_accountId_idx" ON "JournalLine"("tenantId", "accountId");

-- CreateIndex
CREATE INDEX "JournalLine_tenantId_partnerId_idx" ON "JournalLine"("tenantId", "partnerId");

-- CreateIndex
CREATE INDEX "JournalLine_tenantId_productId_idx" ON "JournalLine"("tenantId", "productId");

-- AddForeignKey
ALTER TABLE "AccountingPeriod" ADD CONSTRAINT "AccountingPeriod_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountingPeriod" ADD CONSTRAINT "AccountingPeriod_lockedByUserId_fkey" FOREIGN KEY ("lockedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Journal" ADD CONSTRAINT "Journal_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Journal" ADD CONSTRAINT "Journal_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "AccountingPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Journal" ADD CONSTRAINT "Journal_postedByUserId_fkey" FOREIGN KEY ("postedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Journal" ADD CONSTRAINT "Journal_reversalOfJournalId_fkey" FOREIGN KEY ("reversalOfJournalId") REFERENCES "Journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "Journal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ChartAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
