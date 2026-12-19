ALTER TABLE "AccessRequest" ADD COLUMN "ownerName" TEXT;
ALTER TABLE "AccessRequest" ALTER COLUMN "stockSetup" DROP NOT NULL;
ALTER TABLE "AccessRequest" ALTER COLUMN "firstWorkflow" DROP NOT NULL;
