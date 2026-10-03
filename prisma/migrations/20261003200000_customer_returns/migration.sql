-- CreateEnum
CREATE TYPE "ReturnType" AS ENUM ('CUSTOMER_RETURN', 'SUPPLIER_RETURN');

-- CreateEnum
CREATE TYPE "ReturnStatus" AS ENUM ('REQUESTED', 'APPROVED', 'RECEIVED', 'INSPECTED', 'CREDITED', 'REFUNDED', 'CLOSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "Return" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "returnType" "ReturnType" NOT NULL,
    "partnerId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "status" "ReturnStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT,
    "approvedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sourceLineType" TEXT NOT NULL,
    "sourceLineId" TEXT NOT NULL,
    "requestedQty" DECIMAL(18,6) NOT NULL,
    "receivedQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "restockedQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "writtenOffQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "creditedQty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Return_tenantId_reference_key" ON "Return"("tenantId", "reference");

-- CreateIndex
CREATE INDEX "Return_tenantId_returnType_status_createdAt_idx" ON "Return"("tenantId", "returnType", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Return_tenantId_sourceType_sourceId_idx" ON "Return"("tenantId", "sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "Return_tenantId_partnerId_idx" ON "Return"("tenantId", "partnerId");

-- CreateIndex
CREATE INDEX "ReturnLine_tenantId_returnId_idx" ON "ReturnLine"("tenantId", "returnId");

-- CreateIndex
CREATE INDEX "ReturnLine_tenantId_productId_idx" ON "ReturnLine"("tenantId", "productId");

-- CreateIndex
CREATE INDEX "ReturnLine_tenantId_sourceLineType_sourceLineId_idx" ON "ReturnLine"("tenantId", "sourceLineType", "sourceLineId");

-- AddForeignKey
ALTER TABLE "Return" ADD CONSTRAINT "Return_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Return" ADD CONSTRAINT "Return_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Return" ADD CONSTRAINT "Return_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "Return"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
