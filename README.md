# Ordra API

Backend API for Ordra, a Nigeria-first multi-tenant ERP.

## Current Scope

This is the first backend foundation. It includes:

- NestJS application shell.
- PostgreSQL Prisma schema.
- Tenant, branch and warehouse foundation.
- Tenant provisioning with first admin, branch, warehouse, admin role and permissions.
- User membership, branch/warehouse scope and RBAC foundation.
- Audit event foundation.
- Idempotency key foundation.
- Health endpoint at `GET /api/health`.
- Local PostgreSQL and Redis Docker Compose services.
- Initial SQL migration at `prisma/migrations/20261002070000_initial_foundation`.

## Setup

```bash
npm install
copy .env.example .env
docker compose up -d
npm run prisma:generate
npm run prisma:migrate
npm run start:dev
```

## Early API Surface

- `POST /api/tenants/provision` provisions a new tenant with its first admin.
- `GET /api/tenants/current/structure` returns current tenant branches and warehouses.
- `POST /api/tenants/current/branches` creates a branch.
- `POST /api/tenants/current/warehouses` creates a warehouse.
- `GET /api/access/permissions` lists permissions.
- `GET /api/access/roles` lists roles.
- `POST /api/access/roles` creates a role.
- `POST /api/access/roles/:roleId/permissions` grants a permission.
- `GET /api/identity/members` lists tenant members.
- `POST /api/identity/members` invites a tenant member.
- `PATCH /api/identity/members/:membershipId/activate` activates a member.
- `POST /api/identity/members/:membershipId/roles` assigns a role.

Protected endpoints require:

```text
x-tenant-id: <tenant id>
x-user-id: <user id>
```

Real authentication is still pending; these headers are a development bridge for the RBAC foundation.
