-- CreateEnum
CREATE TYPE "SalesOrderApprovalDecision" AS ENUM ('APPROVED', 'REJECTED', 'RETURNED');

-- CreateTable
CREATE TABLE "SalesOrderApprovalEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "decision" "SalesOrderApprovalDecision" NOT NULL,
    "decidedByUserId" TEXT,
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesOrderApprovalEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalesOrderApprovalEvent_tenantId_salesOrderId_createdAt_idx" ON "SalesOrderApprovalEvent"("tenantId", "salesOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "SalesOrderApprovalEvent_tenantId_decision_createdAt_idx" ON "SalesOrderApprovalEvent"("tenantId", "decision", "createdAt");

-- AddForeignKey
ALTER TABLE "SalesOrderApprovalEvent" ADD CONSTRAINT "SalesOrderApprovalEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderApprovalEvent" ADD CONSTRAINT "SalesOrderApprovalEvent_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderApprovalEvent" ADD CONSTRAINT "SalesOrderApprovalEvent_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
