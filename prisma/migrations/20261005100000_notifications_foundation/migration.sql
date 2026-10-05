-- Notification centre foundation for approval prompts, job updates and operational alerts.
CREATE TYPE "NotificationType" AS ENUM ('APPROVAL_NEEDED', 'LOW_STOCK', 'OVERDUE_BALANCE', 'JOB_DONE', 'JOB_FAILED', 'DOCUMENT_READY', 'SYSTEM_ALERT');

CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "notificationType" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "entityType" TEXT,
    "entityId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Notification_tenantId_recipientUserId_readAt_createdAt_idx" ON "Notification"("tenantId", "recipientUserId", "readAt", "createdAt");
CREATE INDEX "Notification_tenantId_notificationType_createdAt_idx" ON "Notification"("tenantId", "notificationType", "createdAt");
CREATE INDEX "Notification_tenantId_entityType_entityId_idx" ON "Notification"("tenantId", "entityType", "entityId");

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
