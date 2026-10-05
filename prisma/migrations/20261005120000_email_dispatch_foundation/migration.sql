-- Email dispatch foundation for queued provider-agnostic email delivery jobs.
CREATE TYPE "EmailDispatchStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'CANCELLED');

CREATE TABLE "EmailDispatch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "recipientEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "bodyText" TEXT,
    "bodyHtml" TEXT,
    "status" "EmailDispatchStatus" NOT NULL DEFAULT 'QUEUED',
    "entityType" TEXT,
    "entityId" TEXT,
    "jobId" TEXT NOT NULL,
    "requestedByUserId" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailDispatch_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmailDispatch_tenantId_status_createdAt_idx" ON "EmailDispatch"("tenantId", "status", "createdAt");
CREATE INDEX "EmailDispatch_tenantId_recipientEmail_createdAt_idx" ON "EmailDispatch"("tenantId", "recipientEmail", "createdAt");
CREATE INDEX "EmailDispatch_tenantId_entityType_entityId_idx" ON "EmailDispatch"("tenantId", "entityType", "entityId");
CREATE INDEX "EmailDispatch_tenantId_jobId_idx" ON "EmailDispatch"("tenantId", "jobId");

ALTER TABLE "EmailDispatch" ADD CONSTRAINT "EmailDispatch_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmailDispatch" ADD CONSTRAINT "EmailDispatch_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "BackgroundJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmailDispatch" ADD CONSTRAINT "EmailDispatch_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
