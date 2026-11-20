import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContext } from './tenancy.service';

export type LocationAccess = {
  allLocations: boolean;
  branchIds: string[];
  warehouseIds: string[];
};

type ScopedMembership = {
  roles: Array<{ role: { tenantId: string; permissions: Array<{ permission: { key: string } }> } }>;
  branchScopes?: Array<{ branch: { id: string; tenantId: string; isActive: boolean } }>;
  warehouseScopes?: Array<{
    warehouse: { id: string; tenantId: string; branchId: string | null; isActive: boolean };
  }>;
};

export function membershipLocationAccess(
  tenantId: string,
  membership: ScopedMembership,
): LocationAccess {
  const allLocations = membership.roles.some(
    ({ role }) =>
      role.tenantId === tenantId &&
      role.permissions.some(({ permission }) => permission.key === 'locations.all'),
  );
  const branchIds = (membership.branchScopes ?? [])
    .filter(({ branch }) => branch.tenantId === tenantId && branch.isActive)
    .map(({ branch }) => branch.id);
  const warehouseIds = (membership.warehouseScopes ?? [])
    .filter(
      ({ warehouse }) =>
        warehouse.tenantId === tenantId &&
        warehouse.isActive &&
        warehouse.branchId !== null &&
        branchIds.includes(warehouse.branchId),
    )
    .map(({ warehouse }) => warehouse.id);
  return { allLocations, branchIds, warehouseIds };
}

function access(context: TenantContext): LocationAccess {
  if (!context.locationAccess) throw new ForbiddenException('Location access is required.');
  return context.locationAccess;
}

export function assertAllLocations(context: TenantContext) {
  if (!access(context).allLocations) {
    throw new ForbiddenException('This action requires access to all locations.');
  }
}

export function branchWhere(context: TenantContext): Prisma.BranchWhereInput {
  const scope = access(context);
  return {
    tenantId: context.tenantId,
    ...(scope.allLocations ? {} : { id: { in: scope.branchIds } }),
  };
}

export function warehouseWhere(context: TenantContext): Prisma.WarehouseWhereInput {
  const scope = access(context);
  return {
    tenantId: context.tenantId,
    ...(scope.allLocations
      ? {}
      : {
          id: { in: scope.warehouseIds },
          branchId: { in: scope.branchIds },
          isActive: true,
          branch: { isActive: true, tenantId: context.tenantId },
        }),
  };
}

export function warehouseRecordWhere(context: TenantContext) {
  return { tenantId: context.tenantId, warehouse: warehouseWhere(context) };
}

export function salesOrderWhere(context: TenantContext): Prisma.SalesOrderWhereInput {
  const scope = access(context);
  return {
    ...warehouseRecordWhere(context),
    ...(scope.allLocations ? {} : { branchId: { in: scope.branchIds } }),
  };
}

export function purchaseOrderWhere(context: TenantContext): Prisma.PurchaseOrderWhereInput {
  const scope = access(context);
  return {
    ...warehouseRecordWhere(context),
    ...(scope.allLocations ? {} : { branchId: { in: scope.branchIds } }),
  };
}

export function invoiceWhere(context: TenantContext): Prisma.InvoiceWhereInput {
  return { tenantId: context.tenantId, salesOrder: salesOrderWhere(context) };
}

export function dispatchWhere(context: TenantContext): Prisma.DispatchWhereInput {
  return { ...warehouseRecordWhere(context), salesOrder: salesOrderWhere(context) };
}

export function purchaseReceiptWhere(context: TenantContext): Prisma.PurchaseReceiptWhereInput {
  return { ...warehouseRecordWhere(context), purchaseOrder: purchaseOrderWhere(context) };
}

export function countLineWhere(context: TenantContext): Prisma.StockCountLineWhereInput {
  return { tenantId: context.tenantId, stockCount: warehouseRecordWhere(context) };
}

export function returnLineWhere(context: TenantContext): Prisma.ReturnLineWhereInput {
  return { tenantId: context.tenantId, returnRecord: returnWhere(context) };
}

export function salesOrderLineWhere(context: TenantContext): Prisma.SalesOrderLineWhereInput {
  return { tenantId: context.tenantId, salesOrder: salesOrderWhere(context) };
}

export function purchaseOrderLineWhere(context: TenantContext): Prisma.PurchaseOrderLineWhereInput {
  return { tenantId: context.tenantId, purchaseOrder: purchaseOrderWhere(context) };
}

export function supplierBillWhere(context: TenantContext): Prisma.SupplierBillWhereInput {
  return { tenantId: context.tenantId, purchaseOrder: purchaseOrderWhere(context) };
}

export function creditNoteWhere(context: TenantContext): Prisma.CreditNoteWhereInput {
  return { tenantId: context.tenantId, invoice: invoiceWhere(context) };
}

export function customerPaymentWhere(context: TenantContext): Prisma.CustomerPaymentWhereInput {
  if (access(context).allLocations) return { tenantId: context.tenantId };
  // A receipt spanning locations must not expose allocations outside this user's scope.
  return {
    tenantId: context.tenantId,
    allocations: {
      some: {},
      every: { tenantId: context.tenantId, invoice: invoiceWhere(context) },
    },
  };
}

export function supplierPaymentWhere(context: TenantContext): Prisma.SupplierPaymentWhereInput {
  if (access(context).allLocations) return { tenantId: context.tenantId };
  return {
    tenantId: context.tenantId,
    allocations: {
      some: {},
      every: { tenantId: context.tenantId, supplierBill: supplierBillWhere(context) },
    },
  };
}

export function transferWhere(context: TenantContext): Prisma.StockTransferWhereInput {
  return {
    tenantId: context.tenantId,
    sourceWarehouse: warehouseWhere(context),
    destinationWarehouse: warehouseWhere(context),
  };
}

export function returnWhere(context: TenantContext): Prisma.ReturnWhereInput {
  const scope = access(context);
  return {
    tenantId: context.tenantId,
    ...(scope.allLocations ? {} : { warehouse: warehouseWhere(context) }),
  };
}
