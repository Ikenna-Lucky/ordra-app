-- Bank reconciliation foundation for matching imported statement lines to payment records.
CREATE TYPE "BankStatementStatus" AS ENUM ('IMPORTED', 'RECONCILED', 'CANCELLED');
CREATE TYPE "BankStatementLineDirection" AS ENUM ('INFLOW', 'OUTFLOW');
CREATE TYPE "BankReconciliationLineStatus" AS ENUM ('UNMATCHED', 'PARTIALLY_MATCHED', 'MATCHED');
CREATE TYPE "BankReconciliationMatchStatus" AS ENUM ('ACCEPTED', 'REVERSED');
CREATE TYPE "BankReconciliationMatchedEntityType" AS ENUM ('CUSTOMER_PAYMENT', 'SUPPLIER_PAYMENT');

CREATE TABLE "BankStatement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "currencyCode" TEXT NOT NULL DEFAULT 'NGN',
    "openingBalanceMinor" INTEGER,
    "closingBalanceMinor" INTEGER,
    "status" "BankStatementStatus" NOT NULL DEFAULT 'IMPORTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankStatement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BankStatementLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "bankStatementId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "transactionDate" TIMESTAMP(3) NOT NULL,
    "direction" "BankStatementLineDirection" NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "matchedAmountMinor" INTEGER NOT NULL DEFAULT 0,
    "status" "BankReconciliationLineStatus" NOT NULL DEFAULT 'UNMATCHED',
    "description" TEXT,
    "externalReference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankStatementLine_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BankReconciliationMatch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "statementLineId" TEXT NOT NULL,
    "matchedEntityType" "BankReconciliationMatchedEntityType" NOT NULL,
    "matchedEntityId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "status" "BankReconciliationMatchStatus" NOT NULL DEFAULT 'ACCEPTED',
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedByUserId" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reverseReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankReconciliationMatch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BankStatement_tenantId_reference_key" ON "BankStatement"("tenantId", "reference");
CREATE INDEX "BankStatement_tenantId_bankAccountId_periodStart_periodEnd_idx" ON "BankStatement"("tenantId", "bankAccountId", "periodStart", "periodEnd");
CREATE INDEX "BankStatement_tenantId_status_periodEnd_idx" ON "BankStatement"("tenantId", "status", "periodEnd");
CREATE INDEX "BankStatementLine_tenantId_bankStatementId_idx" ON "BankStatementLine"("tenantId", "bankStatementId");
CREATE INDEX "BankStatementLine_tenantId_bankAccountId_transactionDate_idx" ON "BankStatementLine"("tenantId", "bankAccountId", "transactionDate");
CREATE INDEX "BankStatementLine_tenantId_status_transactionDate_idx" ON "BankStatementLine"("tenantId", "status", "transactionDate");
CREATE INDEX "BankStatementLine_tenantId_externalReference_idx" ON "BankStatementLine"("tenantId", "externalReference");
CREATE INDEX "BankReconciliationMatch_tenantId_statementLineId_idx" ON "BankReconciliationMatch"("tenantId", "statementLineId");
CREATE INDEX "BankReconciliationMatch_tenantId_matchedEntityType_matchedEntityId_idx" ON "BankReconciliationMatch"("tenantId", "matchedEntityType", "matchedEntityId");
CREATE INDEX "BankReconciliationMatch_tenantId_status_acceptedAt_idx" ON "BankReconciliationMatch"("tenantId", "status", "acceptedAt");

ALTER TABLE "BankStatement" ADD CONSTRAINT "BankStatement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankStatement" ADD CONSTRAINT "BankStatement_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_bankStatementId_fkey" FOREIGN KEY ("bankStatementId") REFERENCES "BankStatement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankReconciliationMatch" ADD CONSTRAINT "BankReconciliationMatch_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankReconciliationMatch" ADD CONSTRAINT "BankReconciliationMatch_statementLineId_fkey" FOREIGN KEY ("statementLineId") REFERENCES "BankStatementLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
