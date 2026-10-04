-- CreateEnum
CREATE TYPE "PurchaseOrderApprovalDecision" AS ENUM ('APPROVED', 'REJECTED', 'RETURNED');

-- CreateTable
CREATE TABLE "PurchaseOrderApprovalEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "decision" "PurchaseOrderApprovalDecision" NOT NULL,
    "decidedByUserId" TEXT,
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseOrderApprovalEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PurchaseOrderApprovalEvent_tenantId_purchaseOrderId_createdAt_idx" ON "PurchaseOrderApprovalEvent"("tenantId", "purchaseOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "PurchaseOrderApprovalEvent_tenantId_decision_createdAt_idx" ON "PurchaseOrderApprovalEvent"("tenantId", "decision", "createdAt");

-- AddForeignKey
ALTER TABLE "PurchaseOrderApprovalEvent" ADD CONSTRAINT "PurchaseOrderApprovalEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderApprovalEvent" ADD CONSTRAINT "PurchaseOrderApprovalEvent_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderApprovalEvent" ADD CONSTRAINT "PurchaseOrderApprovalEvent_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
