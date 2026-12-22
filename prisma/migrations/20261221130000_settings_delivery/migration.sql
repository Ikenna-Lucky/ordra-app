ALTER TABLE "Membership"
ADD COLUMN "invitationHash" TEXT,
ADD COLUMN "invitationExpiresAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Membership_invitationHash_key" ON "Membership" ("invitationHash");

ALTER TABLE "EmailDispatch"
ADD COLUMN "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "providerMessageId" TEXT;