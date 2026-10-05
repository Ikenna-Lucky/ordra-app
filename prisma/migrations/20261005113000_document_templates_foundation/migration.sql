-- Document template foundation for tenant-owned printable document layouts.
CREATE TYPE "DocumentTemplateStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

CREATE TABLE "DocumentTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "documentType" "DocumentRenderEntityType" NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "DocumentTemplateStatus" NOT NULL DEFAULT 'ACTIVE',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "contentJson" JSONB NOT NULL DEFAULT '{}',
    "createdByUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentTemplate_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DocumentTemplate_tenantId_documentType_status_isDefault_idx" ON "DocumentTemplate"("tenantId", "documentType", "status", "isDefault");
CREATE INDEX "DocumentTemplate_tenantId_name_status_idx" ON "DocumentTemplate"("tenantId", "name", "status");
CREATE INDEX "DocumentTemplate_tenantId_createdByUserId_createdAt_idx" ON "DocumentTemplate"("tenantId", "createdByUserId", "createdAt");
CREATE UNIQUE INDEX "DocumentTemplate_tenantId_documentType_default_key" ON "DocumentTemplate"("tenantId", "documentType") WHERE "status" = 'ACTIVE' AND "isDefault" = true;
CREATE UNIQUE INDEX "DocumentTemplate_tenantId_name_version_active_key" ON "DocumentTemplate"("tenantId", "name", "version") WHERE "status" = 'ACTIVE';

ALTER TABLE "DocumentTemplate" ADD CONSTRAINT "DocumentTemplate_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DocumentTemplate" ADD CONSTRAINT "DocumentTemplate_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
