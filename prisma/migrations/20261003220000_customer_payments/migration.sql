-- CreateEnum
CREATE TYPE "CustomerPaymentMethod" AS ENUM ('CASH', 'BANK_TRANSFER', 'POS', 'CARD', 'CHEQUE', 'OTHER');

-- CreateEnum
CREATE TYPE "CustomerPaymentStatus" AS ENUM ('RECORDED', 'VOIDED');

-- CreateTable
CREATE TABLE "CustomerPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" "CustomerPaymentMethod" NOT NULL DEFAULT 'BANK_TRANSFER',
    "status" "CustomerPaymentStatus" NOT NULL DEFAULT 'RECORDED',
    "currencyCode" TEXT NOT NULL DEFAULT 'NGN',
    "amountMinor" INTEGER NOT NULL,
    "unappliedMinor" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerPaymentAllocation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerPaymentId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerPaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerPayment_tenantId_reference_key" ON "CustomerPayment"("tenantId", "reference");

-- CreateIndex
CREATE INDEX "CustomerPayment_tenantId_customerId_paymentDate_idx" ON "CustomerPayment"("tenantId", "customerId", "paymentDate");

-- CreateIndex
CREATE INDEX "CustomerPayment_tenantId_bankAccountId_paymentDate_idx" ON "CustomerPayment"("tenantId", "bankAccountId", "paymentDate");

-- CreateIndex
CREATE INDEX "CustomerPayment_tenantId_status_paymentDate_idx" ON "CustomerPayment"("tenantId", "status", "paymentDate");

-- CreateIndex
CREATE INDEX "CustomerPaymentAllocation_tenantId_customerPaymentId_idx" ON "CustomerPaymentAllocation"("tenantId", "customerPaymentId");

-- CreateIndex
CREATE INDEX "CustomerPaymentAllocation_tenantId_invoiceId_idx" ON "CustomerPaymentAllocation"("tenantId", "invoiceId");

-- AddForeignKey
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPaymentAllocation" ADD CONSTRAINT "CustomerPaymentAllocation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPaymentAllocation" ADD CONSTRAINT "CustomerPaymentAllocation_customerPaymentId_fkey" FOREIGN KEY ("customerPaymentId") REFERENCES "CustomerPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPaymentAllocation" ADD CONSTRAINT "CustomerPaymentAllocation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
