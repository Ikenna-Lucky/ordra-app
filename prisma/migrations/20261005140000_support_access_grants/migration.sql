-- Support access grant foundation for tenant-approved support sessions.
CREATE TYPE "SupportAccessGrantStatus" AS ENUM ('ACTIVE', 'REVOKED', 'EXPIRED');

CREATE TABLE "SupportAccessGrant" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "supportOperatorEmail" TEXT,
    "reason" TEXT NOT NULL,
    "scopeJson" JSONB NOT NULL DEFAULT '{}',
    "status" "SupportAccessGrantStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "approvedByTenantUserId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedByTenantUserId" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportAccessGrant_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SupportAccessGrant_tenantId_status_expiresAt_idx" ON "SupportAccessGrant"("tenantId", "status", "expiresAt");
CREATE INDEX "SupportAccessGrant_tenantId_supportOperatorEmail_status_idx" ON "SupportAccessGrant"("tenantId", "supportOperatorEmail", "status");

ALTER TABLE "SupportAccessGrant" ADD CONSTRAINT "SupportAccessGrant_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupportAccessGrant" ADD CONSTRAINT "SupportAccessGrant_approvedByTenantUserId_fkey" FOREIGN KEY ("approvedByTenantUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SupportAccessGrant" ADD CONSTRAINT "SupportAccessGrant_revokedByTenantUserId_fkey" FOREIGN KEY ("revokedByTenantUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
