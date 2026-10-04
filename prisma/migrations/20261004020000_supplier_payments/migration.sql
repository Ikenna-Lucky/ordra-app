-- CreateEnum
CREATE TYPE "SupplierPaymentMethod" AS ENUM ('CASH', 'BANK_TRANSFER', 'POS', 'CARD', 'CHEQUE', 'OTHER');

-- CreateEnum
CREATE TYPE "SupplierPaymentStatus" AS ENUM ('RECORDED', 'VOIDED');

-- CreateTable
CREATE TABLE "SupplierPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" "SupplierPaymentMethod" NOT NULL DEFAULT 'BANK_TRANSFER',
    "status" "SupplierPaymentStatus" NOT NULL DEFAULT 'RECORDED',
    "currencyCode" TEXT NOT NULL DEFAULT 'NGN',
    "amountMinor" INTEGER NOT NULL,
    "unappliedMinor" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierPaymentAllocation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "supplierPaymentId" TEXT NOT NULL,
    "supplierBillId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierPaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierPayment_tenantId_reference_key" ON "SupplierPayment"("tenantId", "reference");

-- CreateIndex
CREATE INDEX "SupplierPayment_tenantId_supplierId_paymentDate_idx" ON "SupplierPayment"("tenantId", "supplierId", "paymentDate");

-- CreateIndex
CREATE INDEX "SupplierPayment_tenantId_bankAccountId_paymentDate_idx" ON "SupplierPayment"("tenantId", "bankAccountId", "paymentDate");

-- CreateIndex
CREATE INDEX "SupplierPayment_tenantId_status_paymentDate_idx" ON "SupplierPayment"("tenantId", "status", "paymentDate");

-- CreateIndex
CREATE INDEX "SupplierPaymentAllocation_tenantId_supplierPaymentId_idx" ON "SupplierPaymentAllocation"("tenantId", "supplierPaymentId");

-- CreateIndex
CREATE INDEX "SupplierPaymentAllocation_tenantId_supplierBillId_idx" ON "SupplierPaymentAllocation"("tenantId", "supplierBillId");

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPaymentAllocation" ADD CONSTRAINT "SupplierPaymentAllocation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPaymentAllocation" ADD CONSTRAINT "SupplierPaymentAllocation_supplierPaymentId_fkey" FOREIGN KEY ("supplierPaymentId") REFERENCES "SupplierPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPaymentAllocation" ADD CONSTRAINT "SupplierPaymentAllocation_supplierBillId_fkey" FOREIGN KEY ("supplierBillId") REFERENCES "SupplierBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
