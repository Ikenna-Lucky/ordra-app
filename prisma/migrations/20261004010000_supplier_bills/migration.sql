-- CreateEnum
CREATE TYPE "SupplierBillStatus" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED', 'REVERSED');

-- CreateEnum
CREATE TYPE "SupplierBillPaymentStatus" AS ENUM ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'OVERPAID');

-- AlterTable
ALTER TABLE "PurchaseReceiptLine" ADD COLUMN "billedQty" DECIMAL(18,6) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SupplierBill" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "supplierInvoiceReference" TEXT,
    "supplierId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "purchaseReceiptId" TEXT NOT NULL,
    "status" "SupplierBillStatus" NOT NULL DEFAULT 'DRAFT',
    "paymentStatus" "SupplierBillPaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "billDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "currencyCode" TEXT NOT NULL DEFAULT 'NGN',
    "subtotalMinor" INTEGER NOT NULL DEFAULT 0,
    "taxTotalMinor" INTEGER NOT NULL DEFAULT 0,
    "grandTotalMinor" INTEGER NOT NULL DEFAULT 0,
    "outstandingMinor" INTEGER NOT NULL DEFAULT 0,
    "postedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierBillLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "supplierBillId" TEXT NOT NULL,
    "purchaseOrderLineId" TEXT NOT NULL,
    "purchaseReceiptLineId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "descriptionSnapshot" TEXT NOT NULL,
    "quantity" DECIMAL(18,6) NOT NULL,
    "unitCostMinor" INTEGER NOT NULL,
    "taxCodeId" TEXT,
    "lineSubtotalMinor" INTEGER NOT NULL,
    "taxTotalMinor" INTEGER NOT NULL DEFAULT 0,
    "lineTotalMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierBillLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierBill_purchaseReceiptId_key" ON "SupplierBill"("purchaseReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierBill_tenantId_reference_key" ON "SupplierBill"("tenantId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierBill_tenantId_purchaseReceiptId_key" ON "SupplierBill"("tenantId", "purchaseReceiptId");

-- CreateIndex
CREATE INDEX "SupplierBill_tenantId_supplierId_billDate_idx" ON "SupplierBill"("tenantId", "supplierId", "billDate");

-- CreateIndex
CREATE INDEX "SupplierBill_tenantId_purchaseOrderId_idx" ON "SupplierBill"("tenantId", "purchaseOrderId");

-- CreateIndex
CREATE INDEX "SupplierBill_tenantId_status_billDate_idx" ON "SupplierBill"("tenantId", "status", "billDate");

-- CreateIndex
CREATE INDEX "SupplierBill_tenantId_paymentStatus_dueDate_idx" ON "SupplierBill"("tenantId", "paymentStatus", "dueDate");

-- CreateIndex
CREATE INDEX "SupplierBillLine_tenantId_supplierBillId_idx" ON "SupplierBillLine"("tenantId", "supplierBillId");

-- CreateIndex
CREATE INDEX "SupplierBillLine_tenantId_purchaseOrderLineId_idx" ON "SupplierBillLine"("tenantId", "purchaseOrderLineId");

-- CreateIndex
CREATE INDEX "SupplierBillLine_tenantId_purchaseReceiptLineId_idx" ON "SupplierBillLine"("tenantId", "purchaseReceiptLineId");

-- CreateIndex
CREATE INDEX "SupplierBillLine_tenantId_productId_idx" ON "SupplierBillLine"("tenantId", "productId");

-- AddForeignKey
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_purchaseReceiptId_fkey" FOREIGN KEY ("purchaseReceiptId") REFERENCES "PurchaseReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBillLine" ADD CONSTRAINT "SupplierBillLine_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBillLine" ADD CONSTRAINT "SupplierBillLine_supplierBillId_fkey" FOREIGN KEY ("supplierBillId") REFERENCES "SupplierBill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBillLine" ADD CONSTRAINT "SupplierBillLine_purchaseOrderLineId_fkey" FOREIGN KEY ("purchaseOrderLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBillLine" ADD CONSTRAINT "SupplierBillLine_purchaseReceiptLineId_fkey" FOREIGN KEY ("purchaseReceiptLineId") REFERENCES "PurchaseReceiptLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBillLine" ADD CONSTRAINT "SupplierBillLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierBillLine" ADD CONSTRAINT "SupplierBillLine_taxCodeId_fkey" FOREIGN KEY ("taxCodeId") REFERENCES "TaxCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;
