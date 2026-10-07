-- AlterTable
ALTER TABLE "PlatformSubscriptionInvoice"
ADD COLUMN "providerAccessCode" TEXT,
ADD COLUMN "paymentCheckoutUrl" TEXT,
ADD COLUMN "paymentInitiatedAt" TIMESTAMP(3);
