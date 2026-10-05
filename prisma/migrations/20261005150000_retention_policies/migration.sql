-- Tenant retention policy foundation. These records define policy only; cleanup workers are a later phase.
CREATE TYPE "TenantRetentionSubject" AS ENUM (
    'AUDIT_EVENTS',
    'STORED_FILES',
    'EXPORT_JOBS',
    'DOCUMENT_RENDERS',
    'BACKGROUND_JOBS',
    'NOTIFICATIONS',
    'SUPPORT_ACCESS_GRANTS'
);

CREATE TABLE "TenantRetentionPolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subject" "TenantRetentionSubject" NOT NULL,
    "retainForDays" INTEGER NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantRetentionPolicy_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TenantRetentionPolicy_tenantId_subject_key" ON "TenantRetentionPolicy"("tenantId", "subject");
CREATE INDEX "TenantRetentionPolicy_tenantId_isEnabled_subject_idx" ON "TenantRetentionPolicy"("tenantId", "isEnabled", "subject");

ALTER TABLE "TenantRetentionPolicy" ADD CONSTRAINT "TenantRetentionPolicy_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TenantRetentionPolicy" ADD CONSTRAINT "TenantRetentionPolicy_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
