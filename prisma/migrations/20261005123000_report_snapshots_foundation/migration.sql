-- Report snapshot foundation for queued report generation from saved definitions.
CREATE TYPE "ReportSnapshotStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'EXPIRED');

CREATE TABLE "ReportSnapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "savedReportId" TEXT NOT NULL,
    "reportKey" "SavedReportKey" NOT NULL,
    "filtersJson" JSONB NOT NULL DEFAULT '{}',
    "status" "ReportSnapshotStatus" NOT NULL DEFAULT 'QUEUED',
    "fileId" TEXT,
    "jobId" TEXT NOT NULL,
    "requestedByUserId" TEXT,
    "generatedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ReportSnapshot_tenantId_savedReportId_createdAt_idx" ON "ReportSnapshot"("tenantId", "savedReportId", "createdAt");
CREATE INDEX "ReportSnapshot_tenantId_reportKey_status_createdAt_idx" ON "ReportSnapshot"("tenantId", "reportKey", "status", "createdAt");
CREATE INDEX "ReportSnapshot_tenantId_jobId_idx" ON "ReportSnapshot"("tenantId", "jobId");
CREATE INDEX "ReportSnapshot_tenantId_fileId_idx" ON "ReportSnapshot"("tenantId", "fileId");

ALTER TABLE "ReportSnapshot" ADD CONSTRAINT "ReportSnapshot_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReportSnapshot" ADD CONSTRAINT "ReportSnapshot_savedReportId_fkey" FOREIGN KEY ("savedReportId") REFERENCES "SavedReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReportSnapshot" ADD CONSTRAINT "ReportSnapshot_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ReportSnapshot" ADD CONSTRAINT "ReportSnapshot_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "BackgroundJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReportSnapshot" ADD CONSTRAINT "ReportSnapshot_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
