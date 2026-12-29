import { IdempotencyController } from '../src/idempotency/idempotency.controller';
import { IdempotencyService } from '../src/idempotency/idempotency.service';
import { idempotencyInterceptorProvider } from '../src/idempotency/idempotency.interceptor';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { Server } from 'node:http';
import { AccessGuard } from '../src/access/access.guard';
import { ORDRA_PERMISSIONS } from '../src/access/permissions';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { PasswordService } from '../src/auth/password.service';
import { SessionTokenService } from '../src/auth/session-token.service';
import { SubscriptionAccessService } from '../src/auth/subscription-access.service';
import { PrismaService } from '../src/database/prisma.service';
import { ExportsController } from '../src/exports/exports.controller';
import { ExportsService } from '../src/exports/exports.service';
import { ExportWorkerService } from '../src/exports/export-worker.service';
import { FinanceController } from '../src/finance/finance.controller';
import { FinanceService } from '../src/finance/finance.service';
import { FilesController } from '../src/files/files.controller';
import { FilesService } from '../src/files/files.service';
import { InventoryController } from '../src/inventory/inventory.controller';
import { InventoryService } from '../src/inventory/inventory.service';
import { PurchasingController } from '../src/purchasing/purchasing.controller';
import { PurchasingService } from '../src/purchasing/purchasing.service';
import { ReportsController } from '../src/reports/reports.controller';
import { ReportsService } from '../src/reports/reports.service';
import { SalesController } from '../src/sales/sales.controller';
import { SalesService } from '../src/sales/sales.service';
import { TenantsController } from '../src/tenants/tenants.controller';
import { TenantsService } from '../src/tenants/tenants.service';
import { ConfigService } from '@nestjs/config';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Location access through the API (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let tenantId: string;
  let restrictedToken: string;
  let adminToken: string;
  let emptyToken: string;
  let restrictedMembershipId: string;
  let restrictedUserId: string;
  let branchA: string;
  let branchB: string;
  let warehouseA: string;
  let warehouseB: string;
  let productId: string;
  let customerId: string;
  let hiddenOrder: string;
  let hiddenPurchase: string;
  let hiddenInvoice: string;
  let hiddenReturn: string;
  let hiddenTransfer: string;
  let hiddenCount: string;
  let hiddenCountLine: string;
  let hiddenBill: string;
  let hiddenCredit: string;
  let hiddenCustomerPayment: string;
  let hiddenSupplierPayment: string;
  let foreignOrder: string;
  let restrictedRoleId: string;
  const tokens = new SessionTokenService();

  beforeAll(async () => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1))) {
      throw new Error('Use a disposable test database.');
    }
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    const audit = new AuditService(db);
    const finance = new FinanceService(db);
    const module = await Test.createTestingModule({
      controllers: [
        IdempotencyController,
        SalesController,
        PurchasingController,
        InventoryController,
        FinanceController,
        ExportsController,
        FilesController,
        ReportsController,
        TenantsController,
      ],
      providers: [
        idempotencyInterceptorProvider,
        { provide: IdempotencyService, useValue: new IdempotencyService(db) },
        { provide: PrismaService, useValue: db },
        AccessGuard,
        SubscriptionAccessService,
        {
          provide: AuthService,
          useValue: new AuthService(db, audit, new PasswordService(), tokens),
        },
        { provide: SalesService, useValue: new SalesService(db, finance) },
        { provide: PurchasingService, useValue: new PurchasingService(db, finance) },
        { provide: InventoryService, useValue: new InventoryService(db, audit) },
        { provide: FinanceService, useValue: finance },
        { provide: ExportsService, useValue: new ExportsService(db) },
        { provide: ReportsService, useValue: new ReportsService(db) },
        { provide: FilesService, useValue: new FilesService(db, {} as never) },
        { provide: TenantsService, useValue: new TenantsService(db, audit, new PasswordService()) },
        { provide: ConfigService, useValue: new ConfigService() },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${((app.getHttpServer() as Server).address() as AddressInfo).port}/api`;

    const suffix = randomUUID();
    const tenant = await prisma.tenant.create({
      data: { name: 'Location QA', slug: `locations-${suffix}` },
    });
    tenantId = tenant.id;
    const plan = await prisma.platformPlan.create({
      data: { code: `locations-${suffix}`, name: 'QA', priceMinor: 0 },
    });
    await prisma.tenantSubscription.create({
      data: {
        tenantId,
        platformPlanId: plan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date('2099-01-01'),
      },
    });
    branchA = (await prisma.branch.create({ data: { tenantId, name: 'A', code: 'A' } })).id;
    branchB = (await prisma.branch.create({ data: { tenantId, name: 'B', code: 'B' } })).id;
    warehouseA = (
      await prisma.warehouse.create({
        data: { tenantId, branchId: branchA, name: 'A1', code: 'A1' },
      })
    ).id;
    warehouseB = (
      await prisma.warehouse.create({
        data: { tenantId, branchId: branchB, name: 'B1', code: 'B1' },
      })
    ).id;
    const sibling = await prisma.warehouse.create({
      data: { tenantId, branchId: branchA, name: 'A2', code: 'A2' },
    });
    const unit = await prisma.unitOfMeasure.create({
      data: { tenantId, code: 'EA', name: 'Each' },
    });
    productId = (
      await prisma.product.create({
        data: { tenantId, sku: 'QA', name: 'QA product', baseUnitId: unit.id },
      })
    ).id;
    customerId = (
      await prisma.partner.create({ data: { tenantId, partnerType: 'BOTH', name: 'QA partner' } })
    ).id;
    const permissionIds: string[] = [];
    for (const permission of ORDRA_PERMISSIONS) {
      permissionIds.push(
        (
          await prisma.permission.upsert({
            where: { key: permission.key },
            create: permission,
            update: {},
          })
        ).id,
      );
    }
    const allPermission = await prisma.permission.findUniqueOrThrow({
      where: { key: 'locations.all' },
    });
    const adminRole = await prisma.role.create({
      data: {
        tenantId,
        name: 'QA administrator',
        permissions: {
          create: permissionIds.map((permissionId) => ({ permissionId })),
        },
      },
    });
    restrictedRoleId = (
      await prisma.role.create({
        data: {
          tenantId,
          name: 'QA restricted',
          permissions: {
            create: permissionIds
              .filter((id) => id !== allPermission.id)
              .map((permissionId) => ({ permissionId })),
          },
        },
      })
    ).id;
    async function actor(roleId: string, scoped: boolean) {
      const user = await prisma.user.create({
        data: { email: `${randomUUID()}@example.test`, displayName: 'QA user' },
      });
      const membership = await prisma.membership.create({
        data: {
          tenantId,
          userId: user.id,
          status: 'ACTIVE',
          roles: { create: { roleId } },
          branchScopes: scoped ? { create: { branchId: branchA } } : undefined,
          warehouseScopes: scoped ? { create: { warehouseId: warehouseA } } : undefined,
        },
      });
      const token = tokens.createToken();
      await prisma.session.create({
        data: {
          tenantId,
          userId: user.id,
          membershipId: membership.id,
          tokenHash: tokens.hashToken(token),
          expiresAt: new Date('2099-01-01'),
        },
      });
      return { token, membership, user };
    }
    adminToken = (await actor(adminRole.id, true)).token;
    const restricted = await actor(restrictedRoleId, true);
    restrictedToken = restricted.token;
    restrictedMembershipId = restricted.membership.id;
    restrictedUserId = restricted.user.id;
    emptyToken = (await actor(restrictedRoleId, false)).token;
    for (const [index, warehouseId, branchId] of [
      [0, warehouseA, branchA],
      [1, sibling.id, branchA],
      [2, warehouseB, branchB],
    ] as const) {
      await prisma.stockBalance.create({
        data: { tenantId, warehouseId, productId, onHandQty: 10 },
      });
      const order = await prisma.salesOrder.create({
        data: {
          tenantId,
          reference: `SO-${index}`,
          customerId,
          branchId,
          warehouseId,
          grandTotalMinor: 100,
          subtotalMinor: 100,
          lines: {
            create: {
              tenantId,
              productId,
              descriptionSnapshot: 'QA',
              orderedQty: 1,
              baseQty: 1,
              unitId: unit.id,
              unitPriceMinor: 100,
              lineSubtotalMinor: 100,
              lineTotalMinor: 100,
            },
          },
        },
      });
      const purchase = await prisma.purchaseOrder.create({
        data: { tenantId, reference: `PO-${index}`, supplierId: customerId, branchId, warehouseId },
      });
      const dispatch = await prisma.dispatch.create({
        data: { tenantId, reference: `DSP-${index}`, salesOrderId: order.id, warehouseId },
      });
      const invoice = await prisma.invoice.create({
        data: {
          tenantId,
          reference: `INV-${index}`,
          status: 'POSTED',
          salesOrderId: order.id,
          dispatchId: dispatch.id,
          customerId,
          dueDate: new Date(),
          grandTotalMinor: 100,
          outstandingMinor: 100,
        },
      });
      if (index === 2) {
        hiddenOrder = order.id;
        hiddenPurchase = purchase.id;
        hiddenInvoice = invoice.id;
        hiddenReturn = (
          await prisma.return.create({
            data: {
              tenantId,
              reference: 'RET-B',
              returnType: 'CUSTOMER_RETURN',
              partnerId: customerId,
              sourceType: 'dispatch',
              sourceId: dispatch.id,
              warehouseId,
            },
          })
        ).id;
        const count = await prisma.stockCount.create({
          data: {
            tenantId,
            reference: 'COUNT-B',
            warehouseId,
            lines: { create: { tenantId, productId, systemQtySnapshot: 10 } },
          },
          include: { lines: true },
        });
        hiddenCount = count.id;
        hiddenCountLine = count.lines[0].id;
      }
    }
    const returnRecord = await prisma.return.findUniqueOrThrow({ where: { id: hiddenReturn } });
    hiddenCredit = (
      await prisma.creditNote.create({
        data: {
          tenantId,
          reference: 'CREDIT-B',
          customerId,
          invoiceId: hiddenInvoice,
          returnId: returnRecord.id,
        },
      })
    ).id;
    const receipt = await prisma.purchaseReceipt.create({
      data: {
        tenantId,
        reference: 'RECEIPT-B',
        purchaseOrderId: hiddenPurchase,
        warehouseId: warehouseB,
      },
    });
    hiddenBill = (
      await prisma.supplierBill.create({
        data: {
          tenantId,
          reference: 'BILL-B',
          supplierId: customerId,
          purchaseOrderId: hiddenPurchase,
          purchaseReceiptId: receipt.id,
          dueDate: new Date(),
        },
      })
    ).id;
    hiddenCustomerPayment = (
      await prisma.customerPayment.create({
        data: {
          tenantId,
          reference: 'PAY-B',
          customerId,
          amountMinor: 10,
          paymentDate: new Date(),
          allocations: { create: { tenantId, invoiceId: hiddenInvoice, amountMinor: 10 } },
        },
      })
    ).id;
    hiddenSupplierPayment = (
      await prisma.supplierPayment.create({
        data: {
          tenantId,
          reference: 'SUP-PAY-B',
          supplierId: customerId,
          amountMinor: 10,
          paymentDate: new Date(),
          allocations: { create: { tenantId, supplierBillId: hiddenBill, amountMinor: 10 } },
        },
      })
    ).id;
    hiddenTransfer = (
      await prisma.stockTransfer.create({
        data: {
          tenantId,
          reference: 'TRANSFER-AB',
          sourceWarehouseId: warehouseA,
          destinationWarehouseId: warehouseB,
        },
      })
    ).id;
    const other = await prisma.tenant.create({
      data: { name: 'Other locations', slug: `other-locations-${suffix}` },
    });
    const foreignBranch = await prisma.branch.create({
      data: { tenantId: other.id, code: 'OTHER', name: 'Other branch' },
    });
    const foreignWarehouse = await prisma.warehouse.create({
      data: {
        tenantId: other.id,
        branchId: foreignBranch.id,
        code: 'OTHER',
        name: 'Other warehouse',
      },
    });
    const foreignCustomer = await prisma.partner.create({
      data: { tenantId: other.id, partnerType: 'CUSTOMER', name: 'Other customer' },
    });
    foreignOrder = (
      await prisma.salesOrder.create({
        data: {
          tenantId: other.id,
          reference: 'OTHER',
          customerId: foreignCustomer.id,
          branchId: foreignBranch.id,
          warehouseId: foreignWarehouse.id,
        },
      })
    ).id;
    await prisma.membershipBranchScope.create({
      data: { membershipId: restrictedMembershipId, branchId: foreignBranch.id },
    });
    await prisma.membershipWarehouseScope.create({
      data: { membershipId: restrictedMembershipId, warehouseId: foreignWarehouse.id },
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  async function request(
    path: string,
    method = 'GET',
    body?: unknown,
    token = restrictedToken,
    key: string | null = randomUUID(),
  ) {
    const response = await fetch(baseUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  }

  it('filters lists and summaries, including sibling warehouses, while administrators see all locations', async () => {
    for (const path of [
      '/sales/orders',
      '/sales/invoices',
      '/purchasing/orders',
      '/inventory/availability',
    ]) {
      const scoped = await request(path);
      expect(scoped.status).toBe(200);
      expect(scoped.body).toHaveLength(1);
      expect((await request(path, 'GET', undefined, adminToken)).body).toHaveLength(3);
      expect((await request(path, 'GET', undefined, emptyToken)).body).toEqual([]);
    }
    expect((await request('/sales/reports/control-summary')).body).toMatchObject({
      orderCount: 1,
      invoicedMinor: 100,
    });
    const { months } = (await request('/sales/reports/monthly')).body as { months: object[] };
    expect(months.at(-1)).toMatchObject({ invoicedMinor: 100, collectedMinor: 0 });
    expect((await request('/sales/reports/receivables-aging')).body).toMatchObject({
      totalOutstandingMinor: 100,
    });
    expect((await request('/purchasing/reports/control-summary')).body).toMatchObject({
      orderCount: 1,
    });
    expect((await request('/inventory/transfers')).body).toEqual([]);
    for (const path of [
      '/sales/credit-notes',
      '/sales/payments',
      '/sales/returns',
      '/purchasing/supplier-bills',
      '/purchasing/payments',
    ]) {
      expect((await request(path)).body).toEqual([]);
      expect((await request(path, 'GET', undefined, adminToken)).body).toHaveLength(1);
    }
  });

  it('hides out-of-scope IDs before reads or mutations and leaves records unchanged', async () => {
    for (const [path, method, body] of [
      [`/sales/orders/${hiddenOrder}`, 'GET', undefined],
      [`/sales/orders/${hiddenOrder}/approve`, 'POST', {}],
      [`/sales/orders/${hiddenOrder}`, 'PATCH', { dueDate: '2026-12-01' }],
      [`/sales/invoices/${hiddenInvoice}/post`, 'POST', {}],
      [`/sales/returns/${hiddenReturn}`, 'GET', undefined],
      [`/sales/credit-notes/${hiddenCredit}`, 'GET', undefined],
      [`/sales/payments/${hiddenCustomerPayment}`, 'GET', undefined],
      [`/purchasing/orders/${hiddenPurchase}`, 'GET', undefined],
      [`/purchasing/supplier-bills/${hiddenBill}`, 'GET', undefined],
      [`/purchasing/payments/${hiddenSupplierPayment}`, 'GET', undefined],
      [`/purchasing/orders/${hiddenPurchase}/approve`, 'POST', {}],
      [`/inventory/transfers/${hiddenTransfer}/dispatch`, 'POST', {}],
      [`/inventory/counts/${hiddenCount}/post`, 'POST', {}],
      [`/inventory/counts/${hiddenCount}/lines/${hiddenCountLine}`, 'PATCH', { physicalQty: 0 }],
    ] as const) {
      expect(await request(path, method, body)).toMatchObject({ status: 404 });
    }
    expect(await prisma.salesOrder.findUniqueOrThrow({ where: { id: hiddenOrder } })).toMatchObject(
      { status: 'DRAFT', dueDate: null },
    );
    expect(await prisma.auditEvent.count({ where: { tenantId } })).toBe(0);
    expect(await request(`/sales/orders/${foreignOrder}`)).toMatchObject({ status: 404 });
    expect(
      await request(`/sales/orders/${foreignOrder}`, 'GET', undefined, adminToken),
    ).toMatchObject({ status: 404 });
  });

  it('rejects unauthorized creation targets before writing stock or commercial records', async () => {
    expect(
      await request('/inventory/adjustments', 'POST', {
        productId,
        warehouseId: warehouseB,
        quantityDelta: -1,
      }),
    ).toMatchObject({ status: 404 });
    expect(
      await request('/sales/orders', 'POST', {
        customerId,
        branchId: branchB,
        warehouseId: warehouseB,
        lines: [{ productId, orderedQty: 1, unitPriceMinor: 100 }],
      }),
    ).toMatchObject({ status: 404 });
    expect(
      await request('/inventory/transfers', 'POST', {
        reference: 'BLOCKED',
        sourceWarehouseId: warehouseA,
        destinationWarehouseId: warehouseB,
        lines: [{ productId, requestedQty: 1 }],
      }),
    ).toMatchObject({ status: 404 });
    expect(await prisma.stockMovement.count({ where: { tenantId } })).toBe(0);
    expect(await prisma.salesOrder.count({ where: { tenantId } })).toBe(3);
  });

  it('blocks tenant-wide reports, exports and downloads even when a restricted role has their action permissions', async () => {
    for (const path of [
      '/finance/reports/trial-balance',
      '/exports',
      `/files/${randomUUID()}/download-url`,
      '/reports/saved',
    ]) {
      expect(await request(path)).toMatchObject({ status: 403 });
    }
    expect(
      await request('/exports', 'POST', { exportType: 'TENANT_EXPORT', subject: 'Blocked export' }),
    ).toMatchObject({ status: 403 });
    expect(await prisma.exportJob.count({ where: { tenantId } })).toBe(0);
  });

  it('returns only assigned locations for the structure picker', async () => {
    const scoped = await request('/tenants/current/structure');
    expect(scoped.status).toBe(200);
    expect(scoped.body).toMatchObject({
      branches: [{ id: branchA }],
      warehouses: [{ id: warehouseA }],
    });
    expect(await request('/tenants/current/health-summary')).toMatchObject({ status: 403 });
  });

  it.each(['sales', 'purchasing'])(
    'edits, submits and approves %s orders without revision numbers',
    async (kind) => {
      const created = await request('/' + kind + '/orders', 'POST', {
        [kind === 'sales' ? 'customerId' : 'supplierId']: customerId,
        branchId: branchA,
        warehouseId: warehouseA,
        lines: [
          {
            productId,
            orderedQty: 1,
            [kind === 'sales' ? 'unitPriceMinor' : 'unitCostMinor']: 100,
          },
        ],
      });
      expect(created.status).toBe(201);
      const order = created.body as { id: string };
      const path = '/' + kind + '/orders/' + order.id;
      expect(await request(path, 'PATCH', { note: 'Updated draft' })).toMatchObject({
        status: 400,
        body: { code: 'VALIDATION_ERROR', details: ['property note should not exist'] },
      });
      expect(await request(path)).toMatchObject({
        status: 200,
        body: { status: 'DRAFT', grandTotalMinor: 100 },
      });
      expect(
        await request(path, 'PATCH', {
          lines: [
            {
              productId,
              orderedQty: 2,
              [kind === 'sales' ? 'unitPriceMinor' : 'unitCostMinor']: 150,
            },
          ],
        }),
      ).toMatchObject({ status: 200, body: { status: 'DRAFT', grandTotalMinor: 300 } });
      const persisted = await request(path);
      expect(persisted).toMatchObject({ status: 200, body: { grandTotalMinor: 300 } });
      const saved = persisted.body as {
        lines: Array<{ productId: string; orderedQty: string }>;
      };
      expect(saved.lines).toHaveLength(1);
      expect(saved.lines[0].productId).toBe(productId);
      expect(Number(saved.lines[0].orderedQty)).toBe(2);
      expect(await request(path + '/submit', 'POST', {})).toMatchObject({
        status: 201,
        body: { status: 'AWAITING_APPROVAL', grandTotalMinor: 300 },
      });
      expect(await request(path + '/approve', 'POST', {})).toMatchObject({
        status: 201,
        body: { status: 'APPROVED', grandTotalMinor: 300 },
      });
      expect(
        await prisma.auditEvent.count({
          where: {
            tenantId,
            entityId: order.id,
            action: kind === 'sales' ? 'SALES_ORDER_UPDATED' : 'PURCHASE_ORDER_UPDATED',
          },
        }),
      ).toBe(1);
    },
  );

  it('allows an assigned user to create, reserve, dispatch and invoice an order', async () => {
    const created = await request('/sales/orders', 'POST', {
      customerId,
      branchId: branchA,
      warehouseId: warehouseA,
      lines: [{ productId, orderedQty: 1, unitPriceMinor: 100 }],
    });
    expect(created.status).toBe(201);
    const order = created.body as { id: string };
    expect(await request(`/sales/orders/${order.id}/submit`, 'POST', {})).toMatchObject({
      status: 201,
    });
    expect(await request(`/sales/orders/${order.id}/approve`, 'POST', {})).toMatchObject({
      status: 201,
    });
    expect(await request(`/sales/orders/${order.id}/reserve`, 'POST', {})).toMatchObject({
      status: 201,
    });
    const dispatched = await request(`/sales/orders/${order.id}/dispatch`, 'POST', {
      reference: 'SCOPED-DISPATCH',
    });
    expect(dispatched.status).toBe(201);
    const dispatch = (dispatched.body as { dispatch: { id: string; lines: Array<{ id: string }> } })
      .dispatch;
    expect(await request(`/sales/dispatches/${dispatch.id}/invoice`, 'POST', {})).toMatchObject({
      status: 201,
    });
    const returned = await request('/sales/returns/customer', 'POST', {
      reference: 'SCOPED-RETURN',
      dispatchId: dispatch.id,
      lines: [{ dispatchLineId: dispatch.lines[0].id, requestedQty: 1 }],
    });
    expect(returned).toMatchObject({ status: 201, body: { warehouseId: warehouseA } });
    expect((await request('/sales/returns')).body).toHaveLength(1);
    const balance = await prisma.stockBalance.findUniqueOrThrow({
      where: { tenantId_productId_warehouseId: { tenantId, productId, warehouseId: warehouseA } },
    });
    expect(balance.onHandQty.toString()).toBe('9');
    expect(balance.reservedQty.toString()).toBe('0');
  });

  it('uses fresh assignments on the next request without issuing another session', async () => {
    await prisma.membershipWarehouseScope.delete({
      where: {
        membershipId_warehouseId: { membershipId: restrictedMembershipId, warehouseId: warehouseA },
      },
    });
    try {
      expect((await request('/inventory/availability')).body).toEqual([]);
    } finally {
      await prisma.membershipWarehouseScope.create({
        data: { membershipId: restrictedMembershipId, warehouseId: warehouseA },
      });
    }
  });

  it('removes access when an assigned warehouse moves to an unassigned branch', async () => {
    await prisma.warehouse.update({ where: { id: warehouseA }, data: { branchId: branchB } });
    try {
      expect((await request('/inventory/availability')).body).toEqual([]);
      expect((await request('/sales/orders')).body).toEqual([]);
    } finally {
      await prisma.warehouse.update({ where: { id: warehouseA }, data: { branchId: branchA } });
    }
  });

  it('rejects queued exports after all-location access is removed', async () => {
    const job = await prisma.backgroundJob.create({
      data: { tenantId, createdByUserId: restrictedUserId, jobType: 'EXPORT', status: 'RUNNING' },
    });
    const worker = new ExportWorkerService(
      prisma as PrismaService,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(worker.processExportJob(job)).rejects.toThrow('all locations');
    expect(await prisma.storedFile.count({ where: { tenantId } })).toBe(0);
    expect(
      await prisma.rolePermission.count({
        where: { roleId: restrictedRoleId, permission: { key: 'locations.all' } },
      }),
    ).toBe(0);
  });
  it.each([
    [
      'sales',
      [
        'orders/ID/submit',
        'orders/ID/cancel',
        'orders/ID/approve',
        'orders/ID/reject',
        'orders/ID/return',
        'orders/ID/reserve',
        'orders/ID/dispatch',
        'credit-notes/ID/post',
        'returns/ID/receive',
        'returns/ID/credit-note',
        'invoices/ID/post',
        'invoices/ID/payments',
        'dispatches/ID/invoice',
      ],
    ],
    [
      'purchasing',
      [
        'supplier-bills/ID/post',
        'supplier-bills/ID/payments',
        'orders/ID/submit',
        'orders/ID/cancel',
        'orders/ID/approve',
        'orders/ID/reject',
        'orders/ID/return',
        'orders/ID/receive',
        'receipts/ID/bill',
      ],
    ],
    [
      'inventory',
      [
        'adjustments',
        'reservations',
        'reservations/ID/release',
        'transfers/ID/dispatch',
        'transfers/ID/receive',
        'quarantine',
        'quarantine/release',
        'counts/ID/submit',
        'counts/ID/post',
      ],
    ],
    [
      'finance',
      [
        'periods/ID/lock',
        'bank-statements/ID/lines/ID/matches',
        'bank-statements/ID/lines/ID/matches/ID/reverse',
        'journals/ID/post',
        'journals/ID/reverse',
      ],
    ],
  ])('requires keys before executing %s posting commands', async (domain, routes) => {
    const before = await prisma.idempotencyKey.count({ where: { tenantId } });
    expect(await request('/inventory/adjustments', 'POST', {}, '', null)).toMatchObject({
      status: 401,
    });
    expect(await request('/inventory/adjustments', 'POST', {}, adminToken, 'short')).toMatchObject({
      status: 400,
    });
    for (const route of routes) {
      expect(await request('/' + domain + '/' + route, 'POST', {}, adminToken, null)).toMatchObject(
        { status: 400, body: { code: 'IDEMPOTENCY_KEY_REQUIRED' } },
      );
    }
    expect(await prisma.idempotencyKey.count({ where: { tenantId } })).toBe(before);
  });

  it('executes a simultaneous stock request once and safely replays its saved response', async () => {
    const key = randomUUID();
    const body = {
      warehouseId: warehouseA,
      productId,
      quantityDelta: 2,
      sourceType: 'IDEMPOTENCY_QA',
      sourceId: key,
    };
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        request('/inventory/adjustments', 'POST', body, restrictedToken, key),
      ),
    );
    const completed = results.filter((result) => result.status === 201);
    expect(completed.length).toBeGreaterThan(0);
    for (const result of results) {
      if (result.status === 201) expect(result.body).toEqual(completed[0].body);
      else expect(result).toMatchObject({ status: 409, body: { code: 'OUTCOME_UNCONFIRMED' } });
    }
    expect(await request('/inventory/adjustments', 'POST', body, restrictedToken, key)).toEqual(
      completed[0],
    );
    expect(await prisma.stockMovement.count({ where: { tenantId, sourceId: key } })).toBe(1);
    expect(
      await request(
        '/inventory/adjustments',
        'POST',
        { ...body, quantityDelta: 3 },
        restrictedToken,
        key,
      ),
    ).toMatchObject({ status: 409, body: { code: 'IDEMPOTENCY_MISMATCH' } });
    expect(await request('/inventory/adjustments', 'POST', body, adminToken, key)).toMatchObject({
      status: 409,
      body: { code: 'IDEMPOTENCY_MISMATCH' },
    });
    await prisma.membershipWarehouseScope.delete({
      where: {
        membershipId_warehouseId: { membershipId: restrictedMembershipId, warehouseId: warehouseA },
      },
    });
    try {
      expect(
        await request('/inventory/adjustments', 'POST', body, restrictedToken, key),
      ).toMatchObject({ status: 409, body: { code: 'IDEMPOTENCY_MISMATCH' } });
    } finally {
      await prisma.membershipWarehouseScope.create({
        data: { membershipId: restrictedMembershipId, warehouseId: warehouseA },
      });
    }
    const permission = await prisma.rolePermission.findFirstOrThrow({
      where: { roleId: restrictedRoleId, permission: { key: 'inventory.manage' } },
    });
    await prisma.rolePermission.delete({
      where: {
        roleId_permissionId: { roleId: restrictedRoleId, permissionId: permission.permissionId },
      },
    });
    try {
      expect(
        await request('/inventory/adjustments', 'POST', body, restrictedToken, key),
      ).toMatchObject({ status: 403 });
    } finally {
      await prisma.rolePermission.create({ data: permission });
    }
    const inspected = await request('/idempotency/requests/' + key, 'GET', undefined, adminToken);
    expect(inspected).toMatchObject({
      status: 200,
      body: {
        key,
        actorId: restrictedUserId,
        requestPath: '/api/inventory/adjustments',
        requestMethod: 'POST',
        outcome: 'RESPONSE_SAVED',
      },
    });
    expect(inspected.body).not.toHaveProperty('responseBody');
    expect(inspected.body).not.toHaveProperty('requestHash');
    expect(await request('/idempotency/requests/' + key)).toMatchObject({ status: 403 });
    const otherTenant = await prisma.tenant.create({
      data: { name: 'Other receipt QA', slug: randomUUID() },
    });
    const foreignKey = randomUUID();
    await prisma.idempotencyKey.create({
      data: { tenantId: otherTenant.id, key: foreignKey, requestHash: 'foreign' },
    });
    expect(
      await request('/idempotency/requests/' + foreignKey, 'GET', undefined, adminToken),
    ).toMatchObject({ status: 404 });
  });

  it('rolls stock and audit back when saving a posting receipt fails', async () => {
    const originalBalance = await prisma.stockBalance.findUniqueOrThrow({
      where: { tenantId_productId_warehouseId: { tenantId, productId, warehouseId: warehouseA } },
    });
    const originalAudits = await prisma.auditEvent.count({ where: { tenantId } });
    const key = randomUUID();
    const body = {
      warehouseId: warehouseA,
      productId,
      quantityDelta: 1,
      sourceType: 'IDEMPOTENCY_QA',
      sourceId: key,
    };
    await prisma.$executeRawUnsafe(`CREATE FUNCTION qa_reject_receipt_completion() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW."key" = '${key}' AND NEW."status" = 'COMPLETED' THEN RAISE EXCEPTION 'qa receipt failure'; END IF; RETURN NEW; END; $$;`);
    await prisma.$executeRawUnsafe(
      'CREATE TRIGGER qa_reject_receipt_completion_before_update BEFORE UPDATE ON "IdempotencyKey" FOR EACH ROW EXECUTE FUNCTION qa_reject_receipt_completion()',
    );
    try {
      expect(
        await request('/inventory/adjustments', 'POST', body, restrictedToken, key),
      ).toMatchObject({ status: 500 });
      expect(
        await request('/inventory/adjustments', 'POST', body, restrictedToken, key),
      ).toMatchObject({ status: 409, body: { code: 'OUTCOME_UNCONFIRMED' } });
      expect(await prisma.stockMovement.count({ where: { tenantId, sourceId: key } })).toBe(0);
      expect(
        await request('/idempotency/requests/' + key, 'GET', undefined, adminToken),
      ).toMatchObject({ status: 200, body: { outcome: 'UNCONFIRMED', status: 'IN_PROGRESS' } });
      expect(
        await prisma.stockBalance.findUniqueOrThrow({ where: { id: originalBalance.id } }),
      ).toEqual(originalBalance);
      expect(await prisma.auditEvent.count({ where: { tenantId } })).toBe(originalAudits);
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP TRIGGER qa_reject_receipt_completion_before_update ON "IdempotencyKey"',
      );
      await prisma.$executeRawUnsafe('DROP FUNCTION qa_reject_receipt_completion()');
    }
    expect(
      await request('/inventory/adjustments', 'POST', body, restrictedToken, key),
    ).toMatchObject({ status: 409, body: { code: 'OUTCOME_UNCONFIRMED' } });
    expect(await prisma.stockMovement.count({ where: { tenantId, sourceId: key } })).toBe(0);
  });

  it('keeps failed and legacy receipts unconfirmed rather than treating them as safe to retry', async () => {
    for (const status of ['FAILED', 'IN_PROGRESS'] as const) {
      const key = randomUUID();
      await prisma.idempotencyKey.create({
        data: { tenantId, key, requestHash: 'legacy', status },
      });
      expect(
        await request('/idempotency/requests/' + key, 'GET', undefined, adminToken),
      ).toMatchObject({
        status: 200,
        body: { outcome: 'UNCONFIRMED', actorId: null, requestPath: null },
      });
    }
  });
  it.each(['sales', 'purchasing'])(
    'refuses non-USD %s orders without persisting documents',
    async (kind) => {
      const before =
        kind === 'sales'
          ? await prisma.salesOrder.count({ where: { tenantId } })
          : await prisma.purchaseOrder.count({ where: { tenantId } });
      const body = {
        [kind === 'sales' ? 'customerId' : 'supplierId']: customerId,
        branchId: branchA,
        warehouseId: warehouseA,
        currencyCode: 'NGN',
        lines: [
          {
            productId,
            orderedQty: 1,
            [kind === 'sales' ? 'unitPriceMinor' : 'unitCostMinor']: 100,
          },
        ],
      };
      expect(await request('/' + kind + '/orders', 'POST', body)).toMatchObject({
        status: 400,
        body: { message: 'Ordra supports US dollars (USD) only.' },
      });
      expect(
        kind === 'sales'
          ? await prisma.salesOrder.count({ where: { tenantId } })
          : await prisma.purchaseOrder.count({ where: { tenantId } }),
      ).toBe(before);
    },
  );
  it.each(['sales', 'purchasing'])(
    'rejects %s money outside storage limits through the API',
    async (kind) => {
      const before =
        kind === 'sales'
          ? await prisma.salesOrder.count({ where: { tenantId } })
          : await prisma.purchaseOrder.count({ where: { tenantId } });
      const body = {
        [kind === 'sales' ? 'customerId' : 'supplierId']: customerId,
        branchId: branchA,
        warehouseId: warehouseA,
        lines: [
          {
            productId,
            orderedQty: 1,
            [kind === 'sales' ? 'unitPriceMinor' : 'unitCostMinor']: 2147483648,
          },
        ],
      };
      expect(await request('/' + kind + '/orders', 'POST', body)).toMatchObject({
        status: 400,
        body: { code: 'VALIDATION_ERROR' },
      });
      body.lines = [
        {
          productId,
          orderedQty: 2,
          [kind === 'sales' ? 'unitPriceMinor' : 'unitCostMinor']: 2147483647,
        },
      ];
      expect(await request('/' + kind + '/orders', 'POST', body)).toMatchObject({ status: 400 });
      expect(
        kind === 'sales'
          ? await prisma.salesOrder.count({ where: { tenantId } })
          : await prisma.purchaseOrder.count({ where: { tenantId } }),
      ).toBe(before);
    },
  );
});
