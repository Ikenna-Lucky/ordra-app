-- A private report's name must not reserve that name for everyone else in the tenant.
DROP INDEX "SavedReport_tenantId_name_active_key";

CREATE UNIQUE INDEX "SavedReport_tenantId_createdByUserId_name_active_key" ON "SavedReport" ("tenantId", "createdByUserId", "name")
WHERE
    "status" = 'ACTIVE';