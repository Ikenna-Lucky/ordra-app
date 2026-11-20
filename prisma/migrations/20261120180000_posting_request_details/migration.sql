-- Older receipts remain valid; their original request details are unknown.
ALTER TABLE "IdempotencyKey"
ADD COLUMN "actorId" TEXT,
ADD COLUMN "requestMethod" TEXT,
ADD COLUMN "requestPath" TEXT;