import { Injectable, NotFoundException } from '@nestjs/common';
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
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { BackgroundJobQueryDto } from './dto/background-job-query.dto';

@Injectable()
export class OperationsService {
  constructor(private readonly prisma: PrismaService) {}

  async getUsageSummary(context: TenantContext) {
    const tenantWhere = { tenantId: context.tenantId };
    const activeWhere = { ...tenantWhere, isActive: true };

    const [
      activeMemberships,
      invitedMemberships,
      disabledMemberships,
      activeBranches,
      activeWarehouses,
      stockedProducts,
      serviceProducts,
      activeCustomers,
      activeSuppliers,
      stockBalanceRows,
      stockBalanceProducts,
      openSalesOrders,
      openPurchaseOrders,
      draftInvoices,
      postedInvoices,
      draftSupplierBills,
      postedSupplierBills,
      openAccountingPeriods,
      lockedAccountingPeriods,
      postedJournals,
      backgroundJobsByStatus,
      exportJobs,
      documentRenders,
      emailDispatches,
      reportSnapshots,
      storedFiles,
      storedFileSize,
    ] = await Promise.all([
      this.prisma.membership.count({
        where: { ...tenantWhere, status: MembershipStatus.ACTIVE },
      }),
      this.prisma.membership.count({
        where: { ...tenantWhere, status: MembershipStatus.INVITED },
      }),
      this.prisma.membership.count({
        where: { ...tenantWhere, status: MembershipStatus.DISABLED },
      }),
      this.prisma.branch.count({ where: activeWhere }),
      this.prisma.warehouse.count({ where: activeWhere }),
      this.prisma.product.count({
        where: { ...activeWhere, productType: ProductType.STOCKED },
      }),
      this.prisma.product.count({
        where: { ...activeWhere, productType: ProductType.SERVICE },
      }),
      this.prisma.partner.count({
        where: {
          ...activeWhere,
          partnerType: { in: [PartnerType.CUSTOMER, PartnerType.BOTH] },
        },
      }),
      this.prisma.partner.count({
        where: {
          ...activeWhere,
          partnerType: { in: [PartnerType.SUPPLIER, PartnerType.BOTH] },
        },
      }),
      this.prisma.stockBalance.count({ where: tenantWhere }),
      this.prisma.stockBalance.groupBy({
        by: ['productId'],
        where: tenantWhere,
        _count: { productId: true },
      }),
      this.prisma.salesOrder.count({
        where: {
          ...tenantWhere,
          status: {
            in: [
              SalesOrderStatus.DRAFT,
              SalesOrderStatus.AWAITING_APPROVAL,
              SalesOrderStatus.APPROVED,
              SalesOrderStatus.PARTIALLY_FULFILLED,
            ],
          },
        },
      }),
      this.prisma.purchaseOrder.count({
        where: {
          ...tenantWhere,
          status: {
            in: [
              PurchaseOrderStatus.DRAFT,
              PurchaseOrderStatus.AWAITING_APPROVAL,
              PurchaseOrderStatus.APPROVED,
              PurchaseOrderStatus.PARTIALLY_RECEIVED,
            ],
          },
        },
      }),
      this.prisma.invoice.count({ where: { ...tenantWhere, status: InvoiceStatus.DRAFT } }),
      this.prisma.invoice.count({ where: { ...tenantWhere, status: InvoiceStatus.POSTED } }),
      this.prisma.supplierBill.count({
        where: { ...tenantWhere, status: SupplierBillStatus.DRAFT },
      }),
      this.prisma.supplierBill.count({
        where: { ...tenantWhere, status: SupplierBillStatus.POSTED },
      }),
      this.prisma.accountingPeriod.count({
        where: { ...tenantWhere, status: AccountingPeriodStatus.OPEN },
      }),
      this.prisma.accountingPeriod.count({
        where: { ...tenantWhere, status: AccountingPeriodStatus.LOCKED },
      }),
      this.prisma.journal.count({ where: { ...tenantWhere, status: JournalStatus.POSTED } }),
      this.prisma.backgroundJob.groupBy({
        by: ['status'],
        where: tenantWhere,
        _count: { status: true },
      }),
      this.prisma.exportJob.count({ where: tenantWhere }),
      this.prisma.documentRender.count({ where: tenantWhere }),
      this.prisma.emailDispatch.count({ where: tenantWhere }),
      this.prisma.reportSnapshot.count({ where: tenantWhere }),
      this.prisma.storedFile.count({ where: tenantWhere }),
      this.prisma.storedFile.aggregate({
        where: tenantWhere,
        _sum: { sizeBytes: true },
      }),
    ]);

    return {
      tenantId: context.tenantId,
      generatedAt: new Date().toISOString(),
      users: {
        activeMemberships,
        invitedMemberships,
        disabledMemberships,
      },
      structure: {
        activeBranches,
        activeWarehouses,
      },
      masterData: {
        stockedProducts,
        serviceProducts,
        activeCustomers,
        activeSuppliers,
      },
      inventory: {
        stockBalanceRows,
        productsWithStockBalances: stockBalanceProducts.length,
      },
      operations: {
        openSalesOrders,
        openPurchaseOrders,
        draftInvoices,
        postedInvoices,
        draftSupplierBills,
        postedSupplierBills,
      },
      finance: {
        openAccountingPeriods,
        lockedAccountingPeriods,
        postedJournals,
      },
      workload: {
        backgroundJobs: this.backgroundJobStatusCounts(backgroundJobsByStatus),
        exportJobs,
        documentRenders,
        emailDispatches,
        reportSnapshots,
      },
      storage: {
        storedFiles,
        storedFileSizeBytes: storedFileSize._sum.sizeBytes ?? 0,
      },
    };
  }

  listBackgroundJobs(context: TenantContext, query: BackgroundJobQueryDto) {
    return this.prisma.backgroundJob.findMany({
      where: {
        tenantId: context.tenantId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.jobType ? { jobType: query.jobType } : {}),
      },
      include: this.backgroundJobInclude(),
      orderBy: { createdAt: 'desc' },
      take: query.take ?? 50,
    });
  }

  async getBackgroundJob(context: TenantContext, jobId: string) {
    const job = await this.prisma.backgroundJob.findFirst({
      where: {
        id: jobId,
        tenantId: context.tenantId,
      },
      include: this.backgroundJobInclude(),
    });

    if (!job) {
      throw new NotFoundException('Background job not found for this tenant.');
    }

    return job;
  }

  async getCurrentSubscription(context: TenantContext) {
    const subscription = await this.prisma.tenantSubscription.findFirst({
      where: { tenantId: context.tenantId },
      include: { platformPlan: true },
      orderBy: { currentPeriodEnd: 'desc' },
    });

    if (!subscription) {
      throw new NotFoundException('Tenant subscription not found.');
    }

    return subscription;
  }

  listPlatformInvoices(context: TenantContext) {
    return this.prisma.platformSubscriptionInvoice.findMany({
      where: { tenantId: context.tenantId },
      orderBy: [{ dueDate: 'desc' }, { createdAt: 'desc' }],
    });
  }

  private backgroundJobInclude() {
    return {
      createdByUser: { select: { id: true, email: true, displayName: true } },
      // Linked records explain why a job exists without letting this console mutate worker state.
      exportJobs: { select: { id: true, exportType: true, subject: true, status: true } },
      emailDispatches: { select: { id: true, recipientEmail: true, subject: true, status: true } },
      documentRenders: { select: { id: true, entityType: true, entityId: true, status: true } },
      reportSnapshots: { select: { id: true, reportKey: true, status: true } },
    };
  }

  private backgroundJobStatusCounts(
    rows: Array<{ status: BackgroundJobStatus; _count: { status: number } }>,
  ) {
    return {
      queued: this.countForStatus(rows, BackgroundJobStatus.QUEUED),
      running: this.countForStatus(rows, BackgroundJobStatus.RUNNING),
      completed: this.countForStatus(rows, BackgroundJobStatus.COMPLETED),
      failed: this.countForStatus(rows, BackgroundJobStatus.FAILED),
      cancelled: this.countForStatus(rows, BackgroundJobStatus.CANCELLED),
    };
  }

  private countForStatus(
    rows: Array<{ status: BackgroundJobStatus; _count: { status: number } }>,
    status: BackgroundJobStatus,
  ) {
    return rows.find((row) => row.status === status)?._count.status ?? 0;
  }
}
