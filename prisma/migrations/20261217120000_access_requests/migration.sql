CREATE TABLE "AccessRequest" (
 "id" TEXT NOT NULL, "company" TEXT NOT NULL, "email" TEXT NOT NULL,
 "market" TEXT NOT NULL, "locations" TEXT NOT NULL, "stockSetup" TEXT NOT NULL, "firstWorkflow" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'PENDING', "tenantId" TEXT, "ownerUserId" TEXT,
 "invitationHash" TEXT, "invitationExpiresAt" TIMESTAMP(3), "acceptedAt" TIMESTAMP(3),
 "reviewedBy" TEXT, "reviewedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "AccessRequest_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "AccessRequest_status_check" CHECK ("status" IN ('PENDING','APPROVED','REJECTED'))
);
CREATE UNIQUE INDEX "AccessRequest_email_key" ON "AccessRequest"("email");
CREATE UNIQUE INDEX "AccessRequest_invitationHash_key" ON "AccessRequest"("invitationHash");
CREATE INDEX "AccessRequest_status_createdAt_idx" ON "AccessRequest"("status","createdAt");
CREATE TABLE "OnboardingEmail" (
 "id" TEXT NOT NULL, "recipient" TEXT NOT NULL, "subject" TEXT NOT NULL, "body" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'PENDING', "attempts" INTEGER NOT NULL DEFAULT 0,
 "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lockedAt" TIMESTAMP(3),
 "sentAt" TIMESTAMP(3), "providerMessageId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "OnboardingEmail_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "OnboardingEmail_status_check" CHECK ("status" IN ('PENDING','SENDING','SENT','FAILED'))
);
CREATE INDEX "OnboardingEmail_status_availableAt_idx" ON "OnboardingEmail"("status","availableAt");
