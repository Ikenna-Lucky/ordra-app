ALTER TABLE "CustomerPayment"
ADD COLUMN "voidedAt" TIMESTAMP(3),
ADD COLUMN "voidedByUserId" TEXT,
ADD COLUMN "voidReason" TEXT;

ALTER TABLE "SupplierPayment"
ADD COLUMN "voidedAt" TIMESTAMP(3),
ADD COLUMN "voidedByUserId" TEXT,
ADD COLUMN "voidReason" TEXT;