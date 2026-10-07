-- CreateEnum
CREATE TYPE "PlatformPaymentProvider" AS ENUM ('PAYSTACK');

-- AlterTable
ALTER TABLE "PlatformSubscriptionInvoice"
ADD COLUMN "paymentProvider" "PlatformPaymentProvider",
ADD COLUMN "providerReference" TEXT,
ADD COLUMN "providerConfirmedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PlatformPaymentWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" "PlatformPaymentProvider" NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "invoiceId" TEXT,
    "payloadJson" JSONB NOT NULL DEFAULT '{}',
    "processedAt" TIMESTAMP(3),
    "ignoredAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformPaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformSubscriptionInvoice_paymentProvider_providerReference_key" ON "PlatformSubscriptionInvoice"("paymentProvider", "providerReference");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformPaymentWebhookEvent_provider_providerEventId_key" ON "PlatformPaymentWebhookEvent"("provider", "providerEventId");

-- CreateIndex
CREATE INDEX "PlatformPaymentWebhookEvent_provider_eventType_createdAt_idx" ON "PlatformPaymentWebhookEvent"("provider", "eventType", "createdAt");

-- CreateIndex
CREATE INDEX "PlatformPaymentWebhookEvent_invoiceId_idx" ON "PlatformPaymentWebhookEvent"("invoiceId");

-- AddForeignKey
ALTER TABLE "PlatformPaymentWebhookEvent" ADD CONSTRAINT "PlatformPaymentWebhookEvent_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "PlatformSubscriptionInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
