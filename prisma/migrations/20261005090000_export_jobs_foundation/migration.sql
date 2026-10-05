-- Export/job foundation for Phase 8 operational exports and later worker processing.
CREATE TYPE "StoredFileVisibility" AS ENUM ('PRIVATE', 'TENANT_PRIVATE', 'EXPORT', 'DOCUMENT');
CREATE TYPE "BackgroundJobType" AS ENUM ('IMPORT', 'EXPORT', 'REPORT', 'EMAIL', 'DOCUMENT_RENDER', 'CLEANUP');
CREATE TYPE "BackgroundJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');
CREATE TYPE "ExportType" AS ENUM ('REPORT', 'RECORDS', 'TENANT_EXPORT');
CREATE TYPE "ExportJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'EXPIRED');

CREATE TABLE "StoredFile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "storageKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "checksum" TEXT,
    "visibility" "StoredFileVisibility" NOT NULL DEFAULT 'PRIVATE',
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BackgroundJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "jobType" "BackgroundJobType" NOT NULL,
    "status" "BackgroundJobStatus" NOT NULL DEFAULT 'QUEUED',
    "progressPercent" INTEGER,
    "payloadJson" JSONB,
    "resultJson" JSONB,
    "errorMessage" TEXT,
    "createdByUserId" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BackgroundJob_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ExportJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "exportType" "ExportType" NOT NULL,
    "subject" TEXT NOT NULL,
    "filtersJson" JSONB,
    "status" "ExportJobStatus" NOT NULL DEFAULT 'QUEUED',
    "fileId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "jobId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StoredFile_storageKey_key" ON "StoredFile"("storageKey");
CREATE INDEX "StoredFile_tenantId_visibility_createdAt_idx" ON "StoredFile"("tenantId", "visibility", "createdAt");
CREATE INDEX "StoredFile_tenantId_fileName_idx" ON "StoredFile"("tenantId", "fileName");
CREATE INDEX "BackgroundJob_tenantId_jobType_status_createdAt_idx" ON "BackgroundJob"("tenantId", "jobType", "status", "createdAt");
CREATE INDEX "BackgroundJob_tenantId_createdByUserId_createdAt_idx" ON "BackgroundJob"("tenantId", "createdByUserId", "createdAt");
CREATE INDEX "ExportJob_tenantId_exportType_status_createdAt_idx" ON "ExportJob"("tenantId", "exportType", "status", "createdAt");
CREATE INDEX "ExportJob_tenantId_jobId_idx" ON "ExportJob"("tenantId", "jobId");
CREATE INDEX "ExportJob_tenantId_fileId_idx" ON "ExportJob"("tenantId", "fileId");

ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BackgroundJob" ADD CONSTRAINT "BackgroundJob_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BackgroundJob" ADD CONSTRAINT "BackgroundJob_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ExportJob" ADD CONSTRAINT "ExportJob_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExportJob" ADD CONSTRAINT "ExportJob_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ExportJob" ADD CONSTRAINT "ExportJob_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "BackgroundJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
