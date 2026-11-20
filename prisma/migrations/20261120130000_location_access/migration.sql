INSERT INTO
    "Permission" ("id", "key", "description")
VALUES
    (
        'permission_locations_all',
        'locations.all',
        'Access all branches and warehouses, subject to action permissions.'
    ) ON CONFLICT ("key") DO
UPDATE
SET
    "description" = EXCLUDED."description";

-- Keep existing tenant administrators able to manage newly created locations.
INSERT INTO
    "RolePermission" ("roleId", "permissionId")
SELECT
    r."id",
    p."id"
FROM
    "Role" r
    CROSS JOIN "Permission" p
WHERE
    r."isSystem" = true
    AND r."name" = 'Tenant Admin'
    AND p."key" = 'locations.all' ON CONFLICT DO NOTHING;

ALTER TABLE "Return"
ADD COLUMN "warehouseId" TEXT;

UPDATE "Return" r
SET
    "warehouseId" = d."warehouseId"
FROM
    "Dispatch" d
WHERE
    r."sourceType" = 'dispatch'
    AND r."sourceId" = d."id"
    AND r."tenantId" = d."tenantId";

ALTER TABLE "Return" ADD CONSTRAINT "Return_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Return_tenantId_warehouseId_idx" ON "Return" ("tenantId", "warehouseId");