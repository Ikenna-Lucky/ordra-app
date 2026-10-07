-- Seed dedicated billing payment permission.
INSERT INTO "Permission" ("id", "key", "description", "createdAt", "updatedAt")
VALUES (
    'permission_operations_billing_pay',
    'operations.billing.pay',
    'Create and verify tenant platform subscription payments.',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO UPDATE
SET
    "description" = EXCLUDED."description",
    "updatedAt" = CURRENT_TIMESTAMP;

-- Existing billing roles that could view platform billing can receive the narrower payment action permission.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT rp."roleId", pay_permission."id"
FROM "RolePermission" rp
JOIN "Permission" read_permission ON read_permission."id" = rp."permissionId"
JOIN "Permission" pay_permission ON pay_permission."key" = 'operations.billing.pay'
WHERE read_permission."key" = 'operations.billing.read'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
