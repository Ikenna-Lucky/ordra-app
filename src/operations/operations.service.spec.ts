import {
  AccountingPeriodStatus,
  BackgroundJobStatus,
  InvoiceStatus,
  JournalStatus,
  MembershipStatus,
  PartnerType,
  ProductType,
  PurchaseOrderStatus,
  SalesOrderStatus,
  SupplierBillStatus,
} from '@prisma/client';
import { OperationsService } from './operations.service';

describe('OperationsService', () => {
  it('builds a tenant-scoped usage summary', async () => {
    const calls: Array<{ model: string; method: string; args: unknown }> = [];
    const record = (model: string, method: string, result: unknown) => {
      return jest.fn((args) => {
        calls.push({ model, method, args });
        return Promise.resolve(result);
      });
    };
    const prisma = {
      membership: { count: record('membership', 'count', 2) },
      branch: { count: record('branch', 'count', 3) },
      warehouse: { count: record('warehouse', 'count', 4) },
      product: { count: record('product', 'count', 5) },
      partner: { count: record('partner', 'count', 6) },
      stockBalance: {
        count: record('stockBalance', 'count', 7),
        groupBy: record('stockBalance', 'groupBy', [{ productId: 'prod_1' }, { productId: 'prod_2' }]),
      },
      salesOrder: { count: record('salesOrder', 'count', 8) },
      purchaseOrder: { count: record('purchaseOrder', 'count', 9) },
      invoice: { count: record('invoice', 'count', 10) },
      supplierBill: { count: record('supplierBill', 'count', 11) },
      accountingPeriod: { count: record('accountingPeriod', 'count', 12) },
      journal: { count: record('journal', 'count', 13) },
      backgroundJob: {
        groupBy: record('backgroundJob', 'groupBy', [
          { status: BackgroundJobStatus.QUEUED, _count: { status: 4 } },
          { status: BackgroundJobStatus.FAILED, _count: { status: 1 } },
        ]),
      },
      exportJob: { count: record('exportJob', 'count', 14) },
      documentRender: { count: record('documentRender', 'count', 15) },
      emailDispatch: { count: record('emailDispatch', 'count', 16) },
      reportSnapshot: { count: record('reportSnapshot', 'count', 17) },
      storedFile: {
        count: record('storedFile', 'count', 18),
        aggregate: record('storedFile', 'aggregate', { _sum: { sizeBytes: 2048 } }),
      },
    };
    const service = new OperationsService(prisma as never);

    const summary = await service.getUsageSummary({ tenantId: 'tenant_1', userId: 'user_1' });

    expect(summary).toMatchObject({
      tenantId: 'tenant_1',
      users: {
        activeMemberships: 2,
        invitedMemberships: 2,
        disabledMemberships: 2,
      },
      inventory: {
        stockBalanceRows: 7,
        productsWithStockBalances: 2,
      },
      workload: {
        backgroundJobs: {
          queued: 4,
          running: 0,
          completed: 0,
          failed: 1,
          cancelled: 0,
        },
      },
      storage: {
        storedFiles: 18,
        storedFileSizeBytes: 2048,
      },
    });

    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          model: 'membership',
          args: { where: { tenantId: 'tenant_1', status: MembershipStatus.ACTIVE } },
        }),
        expect.objectContaining({
          model: 'branch',
          args: { where: { tenantId: 'tenant_1', isActive: true } },
        }),
        expect.objectContaining({
          model: 'product',
          args: { where: { tenantId: 'tenant_1', isActive: true, productType: ProductType.STOCKED } },
        }),
        expect.objectContaining({
          model: 'partner',
          args: {
            where: {
              tenantId: 'tenant_1',
              isActive: true,
              partnerType: { in: [PartnerType.CUSTOMER, PartnerType.BOTH] },
            },
          },
        }),
        expect.objectContaining({
          model: 'salesOrder',
          args: {
            where: {
              tenantId: 'tenant_1',
              status: {
                in: [
                  SalesOrderStatus.DRAFT,
                  SalesOrderStatus.AWAITING_APPROVAL,
                  SalesOrderStatus.APPROVED,
                  SalesOrderStatus.PARTIALLY_FULFILLED,
                ],
              },
            },
          },
        }),
        expect.objectContaining({
          model: 'purchaseOrder',
          args: {
            where: {
              tenantId: 'tenant_1',
              status: {
                in: [
                  PurchaseOrderStatus.DRAFT,
                  PurchaseOrderStatus.AWAITING_APPROVAL,
                  PurchaseOrderStatus.APPROVED,
                  PurchaseOrderStatus.PARTIALLY_RECEIVED,
                ],
              },
            },
          },
        }),
        expect.objectContaining({
          model: 'invoice',
          args: { where: { tenantId: 'tenant_1', status: InvoiceStatus.DRAFT } },
        }),
        expect.objectContaining({
          model: 'supplierBill',
          args: { where: { tenantId: 'tenant_1', status: SupplierBillStatus.POSTED } },
        }),
        expect.objectContaining({
          model: 'accountingPeriod',
          args: { where: { tenantId: 'tenant_1', status: AccountingPeriodStatus.LOCKED } },
        }),
        expect.objectContaining({
          model: 'journal',
          args: { where: { tenantId: 'tenant_1', status: JournalStatus.POSTED } },
        }),
      ]),
    );
  });
});
