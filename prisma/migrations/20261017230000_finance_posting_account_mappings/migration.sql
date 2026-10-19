-- Keep mappings tenant-owned at the database layer, including the account relation.
CREATE UNIQUE INDEX "ChartAccount_tenantId_id_key" ON "ChartAccount"("tenantId", "id");

CREATE TABLE "FinancePostingAccountMapping" (
    "tenantId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinancePostingAccountMapping_pkey" PRIMARY KEY ("tenantId", "role")
);

CREATE INDEX "FinancePostingAccountMapping_tenantId_accountId_idx" ON "FinancePostingAccountMapping"("tenantId", "accountId");

ALTER TABLE "FinancePostingAccountMapping" ADD CONSTRAINT "FinancePostingAccountMapping_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FinancePostingAccountMapping" ADD CONSTRAINT "FinancePostingAccountMapping_tenantId_accountId_fkey" FOREIGN KEY ("tenantId", "accountId") REFERENCES "ChartAccount"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve existing tenants' working posting routes without assigning a wrong-type account.
INSERT INTO "FinancePostingAccountMapping" ("tenantId", "role", "accountId", "createdAt", "updatedAt")
SELECT account."tenantId", legacy."role", account."id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "ChartAccount" account
JOIN (VALUES
    ('CASH_BANK', '1000', 'ASSET'),
    ('ACCOUNTS_RECEIVABLE', '1100', 'ASSET'),
    ('INPUT_TAX', '1200', 'ASSET'),
    ('ACCOUNTS_PAYABLE', '2000', 'LIABILITY'),
    ('TAX_PAYABLE', '2100', 'LIABILITY'),
    ('SALES_REVENUE', '4000', 'INCOME'),
    ('SALES_RETURNS', '4100', 'INCOME'),
    ('PURCHASES_EXPENSE', '5000', 'EXPENSE')
) AS legacy("role", "code", "accountType")
    ON account."code" = legacy."code"
WHERE account."accountType"::text = legacy."accountType"
  AND account."isActive" = true
  AND account."isPosting" = true;
