CREATE TABLE "DocumentSequence" (
    "tenantId" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "padding" INTEGER NOT NULL DEFAULT 6,
    "nextValue" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DocumentSequence_pkey" PRIMARY KEY ("tenantId", "documentType"),
    CONSTRAINT "DocumentSequence_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DocumentSequence_padding_check" CHECK ("padding" BETWEEN 3 AND 12),
    CONSTRAINT "DocumentSequence_nextValue_check" CHECK ("nextValue" >= 1)
);

INSERT INTO "DocumentSequence" ("tenantId", "documentType", "prefix", "padding", "nextValue", "createdAt", "updatedAt")
SELECT tenant."id", defaults."documentType", defaults."prefix", 6, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Tenant" tenant
CROSS JOIN (VALUES
    ('SALES_ORDER', 'SO-'),
    ('PURCHASE_ORDER', 'PO-'),
    ('INVOICE', 'INV-'),
    ('SUPPLIER_BILL', 'BILL-')
) AS defaults("documentType", "prefix");

-- If an older tenant already used the new numeric format, continue beyond its highest issued value.
UPDATE "DocumentSequence" sequence
SET "nextValue" = GREATEST(1, COALESCE((
    SELECT MAX(SUBSTRING("reference" FROM 4)::INTEGER) + 1
    FROM "SalesOrder"
    WHERE "tenantId" = sequence."tenantId" AND "reference" ~ '^SO-[0-9]{1,9}$'
), 1))
WHERE sequence."documentType" = 'SALES_ORDER';

UPDATE "DocumentSequence" sequence
SET "nextValue" = GREATEST(1, COALESCE((
    SELECT MAX(SUBSTRING("reference" FROM 4)::INTEGER) + 1
    FROM "PurchaseOrder"
    WHERE "tenantId" = sequence."tenantId" AND "reference" ~ '^PO-[0-9]{1,9}$'
), 1))
WHERE sequence."documentType" = 'PURCHASE_ORDER';

UPDATE "DocumentSequence" sequence
SET "nextValue" = GREATEST(1, COALESCE((
    SELECT MAX(SUBSTRING("reference" FROM 5)::INTEGER) + 1
    FROM "Invoice"
    WHERE "tenantId" = sequence."tenantId" AND "reference" ~ '^INV-[0-9]{1,9}$'
), 1))
WHERE sequence."documentType" = 'INVOICE';

UPDATE "DocumentSequence" sequence
SET "nextValue" = GREATEST(1, COALESCE((
    SELECT MAX(SUBSTRING("reference" FROM 6)::INTEGER) + 1
    FROM "SupplierBill"
    WHERE "tenantId" = sequence."tenantId" AND "reference" ~ '^BILL-[0-9]{1,9}$'
), 1))
WHERE sequence."documentType" = 'SUPPLIER_BILL';
