-- Document render foundation for printable operational documents queued through workers.
CREATE TYPE "DocumentRenderEntityType" AS ENUM ('INVOICE', 'CREDIT_NOTE', 'PURCHASE_ORDER', 'PURCHASE_RECEIPT', 'DISPATCH');
CREATE TYPE "DocumentRenderStatus" AS ENUM ('QUEUED', 'RENDERED', 'FAILED', 'CANCELLED');

CREATE TABLE "DocumentRender" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "entityType" "DocumentRenderEntityType" NOT NULL,
    "entityId" TEXT NOT NULL,
    "status" "DocumentRenderStatus" NOT NULL DEFAULT 'QUEUED',
    "fileId" TEXT,
    "jobId" TEXT NOT NULL,
    "renderedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentRender_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DocumentRender_tenantId_entityType_entityId_createdAt_idx" ON "DocumentRender"("tenantId", "entityType", "entityId", "createdAt");
CREATE INDEX "DocumentRender_tenantId_status_createdAt_idx" ON "DocumentRender"("tenantId", "status", "createdAt");
CREATE INDEX "DocumentRender_tenantId_jobId_idx" ON "DocumentRender"("tenantId", "jobId");
CREATE INDEX "DocumentRender_tenantId_fileId_idx" ON "DocumentRender"("tenantId", "fileId");

ALTER TABLE "DocumentRender" ADD CONSTRAINT "DocumentRender_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DocumentRender" ADD CONSTRAINT "DocumentRender_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DocumentRender" ADD CONSTRAINT "DocumentRender_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "BackgroundJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
