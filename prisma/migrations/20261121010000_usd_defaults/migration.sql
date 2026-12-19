-- Defaults affect new records only. Existing currency labels and amounts are preserved.
ALTER TABLE "Tenant"
ALTER COLUMN "countryCode"
SET DEFAULT 'US';

ALTER TABLE "Tenant"
ALTER COLUMN "baseCurrency"
SET DEFAULT 'USD';

ALTER TABLE "Product"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "Partner"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "BankAccount"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "BankStatement"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "PlatformPlan"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "PlatformSubscriptionInvoice"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "PriceList"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "SalesOrder"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "PurchaseOrder"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "SupplierBill"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "SupplierPayment"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "Invoice"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "CreditNote"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';

ALTER TABLE "CustomerPayment"
ALTER COLUMN "currencyCode"
SET DEFAULT 'USD';