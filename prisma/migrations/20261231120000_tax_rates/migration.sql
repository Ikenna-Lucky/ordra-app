ALTER TYPE "TaxType" ADD VALUE 'SALES_TAX';

-- Rates like 8.875% need more than two decimals.
ALTER TABLE "TaxCode"
ADD COLUMN "ratePercent" DECIMAL(9, 6);

UPDATE "TaxCode"
SET
    "ratePercent" = "rateBasisPoints" / 100.0;

ALTER TABLE "TaxCode"
DROP COLUMN "rateBasisPoints";