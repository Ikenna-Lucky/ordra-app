import { CancelOrderDto } from '../common/dto/cancel-order.dto';
import { ReversePaymentDto } from '../common/dto/reverse-payment.dto';
import { paginatedResponse, paginationFromQuery } from '../common/pagination';
import {
  PurchaseOrderView,
  SearchPurchaseOrdersQueryDto,
} from './dto/search-purchase-orders-query.dto';
import {
  allocateMinorAmount,
  assertMoneyMinor,
  assertStoredQuantity,
  convertStoredQuantity,
  documentTotals,
  lineAmountMinor,
} from '../common/money';
import { lineTaxMinor } from '../common/line-tax';
import {
  branchWhere,
  purchaseOrderLineWhere,
  purchaseOrderWhere,
  purchaseReceiptWhere,
  supplierBillWhere,
  supplierPaymentWhere,
  warehouseRecordWhere,
  warehouseWhere,
} from '../tenancy/location-access';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  BankReconciliationMatchedEntityType,
  PartnerType,
  Prisma,
  PurchaseOrderApprovalDecision,
  PurchaseOrderApprovalStatus,
  PurchaseOrderStatus,
  PurchaseReceiptStatus,
  SupplierBillStatus,
  SupplierPaymentStatus,
  SupplierBillPaymentStatus,
  SupplierPaymentMethod,
  StockMovementType,
} from '@prisma/client';
import { assertBaseCurrencyOnlyCurrency } from '../common/currency-policy';
import { nextDocumentReference } from '../common/document-sequences';
import { isEarlierAccountingDate, startOfDay, startOfNextDay } from '../common/accounting-date';
import { PrismaService } from '../database/prisma.service';
import { postingTransaction } from '../idempotency/posting-transaction';
import { FinanceService } from '../finance/finance.service';
import { TenantContext } from '../tenancy/tenancy.service';
import {
  CreatePurchaseOrderDto,
  CreatePurchaseOrderLineDto,
} from './dto/create-purchase-order.dto';
import { DecidePurchaseOrderDto } from './dto/decide-purchase-order.dto';
import { GenerateSupplierBillDto } from './dto/generate-supplier-bill.dto';
import { PostSupplierBillDto } from './dto/post-supplier-bill.dto';
import { PurchasingReportQueryDto } from './dto/purchasing-report-query.dto';
import { ReceivePurchaseOrderDto } from './dto/receive-purchase-order.dto';
import { RecordSupplierPaymentDto } from './dto/record-supplier-payment.dto';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto';

type PurchaseOrderLineInput = CreatePurchaseOrderLineDto;
type SupplierBillLineDraft = Prisma.SupplierBillLineUncheckedCreateWithoutSupplierBillInput & {
  lineSubtotalMinor: number;
  taxTotalMinor: number;
  lineTotalMinor: number;
};
type PurchasingReportDateRange = {
  createdAt?: Prisma.DateTimeFilter;
  receivedAt?: Prisma.DateTimeFilter;
  billDate?: Prisma.DateTimeFilter;
  paymentDate?: Prisma.DateTimeFilter;
};
const DECIMAL_ZERO = new Prisma.Decimal(0);

// What each filter on the purchase orders page shows.
const purchaseOrderViewWhere: Record<PurchaseOrderView, Prisma.PurchaseOrderWhereInput> = {
  all: {},
  approve: { status: PurchaseOrderStatus.AWAITING_APPROVAL },
  receive: {
    status: { in: [PurchaseOrderStatus.APPROVED, PurchaseOrderStatus.PARTIALLY_RECEIVED] },
  },
  received: { status: PurchaseOrderStatus.RECEIVED },
  stopped: {
    status: {
      in: [PurchaseOrderStatus.CANCELLED, PurchaseOrderStatus.CLOSED, PurchaseOrderStatus.REJECTED],
    },
  },
};

@Injectable()
export class PurchasingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
  ) {}

  async getPurchasingControlSummary(context: TenantContext, query: PurchasingReportQueryDto) {
    const range = this.buildReportDateRange(query);
    const asOfDate = query.asOfDate ? new Date(query.asOfDate) : new Date();

    const [
      orderCount,
      pendingApprovalCount,
      approvedAwaitingReceiptCount,
      partiallyReceivedCount,
      receiptCount,
      billTotals,
      paymentTotals,
      openBillCount,
      overdueBillCount,
    ] = await Promise.all([
      this.prisma.purchaseOrder.count({
        where: {
          AND: purchaseOrderWhere(context),
          tenantId: context.tenantId,
          createdAt: range.createdAt,
        },
      }),
      this.prisma.purchaseOrder.count({
        where: {
          AND: purchaseOrderWhere(context),
          tenantId: context.tenantId,
          status: PurchaseOrderStatus.AWAITING_APPROVAL,
          createdAt: range.createdAt,
        },
      }),
      this.prisma.purchaseOrder.count({
        where: {
          AND: purchaseOrderWhere(context),
          tenantId: context.tenantId,
          status: PurchaseOrderStatus.APPROVED,
          createdAt: range.createdAt,
        },
      }),
      this.prisma.purchaseOrder.count({
        where: {
          AND: purchaseOrderWhere(context),
          tenantId: context.tenantId,
          status: PurchaseOrderStatus.PARTIALLY_RECEIVED,
          createdAt: range.createdAt,
        },
      }),
      this.prisma.purchaseReceipt.count({
        where: {
          AND: purchaseReceiptWhere(context),
          tenantId: context.tenantId,
          receivedAt: range.receivedAt,
        },
      }),
      this.prisma.supplierBill.aggregate({
        where: {
          AND: supplierBillWhere(context),
          tenantId: context.tenantId,
          billDate: range.billDate,
          status: SupplierBillStatus.POSTED,
        },
        _sum: { grandTotalMinor: true, outstandingMinor: true },
      }),
      this.prisma.supplierPayment.aggregate({
        where: {
          AND: supplierPaymentWhere(context),
          tenantId: context.tenantId,
          paymentDate: range.paymentDate,
          status: SupplierPaymentStatus.RECORDED,
        },
        _sum: { amountMinor: true },
      }),
      this.prisma.supplierBill.count({
        where: {
          AND: supplierBillWhere(context),
          tenantId: context.tenantId,
          outstandingMinor: { gt: 0 },
          status: SupplierBillStatus.POSTED,
        },
      }),
      this.prisma.supplierBill.count({
        where: {
          AND: supplierBillWhere(context),
          tenantId: context.tenantId,
          outstandingMinor: { gt: 0 },
          dueDate: { lt: startOfDay(asOfDate) },
          status: SupplierBillStatus.POSTED,
        },
      }),
    ]);

    return {
      period: this.reportPeriod(query),
      orderCount,
      pendingApprovalCount,
      approvedAwaitingReceiptCount,
      partiallyReceivedCount,
      receiptCount,
      billedMinor: billTotals._sum.grandTotalMinor ?? 0,
      paymentMadeMinor: paymentTotals._sum.amountMinor ?? 0,
      billOutstandingMinor: billTotals._sum.outstandingMinor ?? 0,
      openBillCount,
      overdueBillCount,
    };
  }

  async getPayablesAging(context: TenantContext, query: PurchasingReportQueryDto) {
    const asOfDate = query.asOfDate ? new Date(query.asOfDate) : new Date();
    const bills = await this.prisma.supplierBill.findMany({
      where: {
        AND: supplierBillWhere(context),
        tenantId: context.tenantId,
        outstandingMinor: { gt: 0 },
        status: SupplierBillStatus.POSTED,
      },
      include: { supplier: true },
      orderBy: [{ dueDate: 'asc' }, { billDate: 'asc' }],
    });

    const buckets = {
      currentMinor: 0,
      days1To30Minor: 0,
      days31To60Minor: 0,
      days61To90Minor: 0,
      over90Minor: 0,
    };

    const billsWithAge = bills.map((bill) => {
      const daysOverdue = Math.max(0, this.daysBetween(bill.dueDate, asOfDate));
      this.addToAgingBucket(buckets, daysOverdue, bill.outstandingMinor);

      return {
        supplierBillId: bill.id,
        reference: bill.reference,
        supplierId: bill.supplierId,
        supplierName: bill.supplier.name,
        billDate: bill.billDate,
        dueDate: bill.dueDate,
        currencyCode: bill.currencyCode,
        outstandingMinor: bill.outstandingMinor,
        daysOverdue,
        paymentStatus: bill.paymentStatus,
      };
    });

    return {
      asOfDate,
      ...buckets,
      totalOutstandingMinor: billsWithAge.reduce((total, bill) => total + bill.outstandingMinor, 0),
      bills: billsWithAge,
    };
  }

  async getPurchasingExceptions(context: TenantContext, query: PurchasingReportQueryDto) {
    const range = this.buildReportDateRange(query);
    const asOfDate = query.asOfDate ? new Date(query.asOfDate) : new Date();

    const [approvalQueue, receivingQueue, receivedNotBilled, overduePayables] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where: {
          AND: purchaseOrderWhere(context),
          tenantId: context.tenantId,
          status: PurchaseOrderStatus.AWAITING_APPROVAL,
          createdAt: range.createdAt,
        },
        include: { supplier: true, warehouse: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.purchaseOrder.findMany({
        where: {
          AND: purchaseOrderWhere(context),
          tenantId: context.tenantId,
          status: { in: [PurchaseOrderStatus.APPROVED, PurchaseOrderStatus.PARTIALLY_RECEIVED] },
          createdAt: range.createdAt,
        },
        include: { supplier: true, warehouse: true },
        orderBy: { expectedDate: 'asc' },
      }),
      this.prisma.purchaseReceipt.findMany({
        where: {
          AND: purchaseReceiptWhere(context),
          tenantId: context.tenantId,
          receivedAt: range.receivedAt,
          supplierBill: null,
        },
        include: { purchaseOrder: { include: { supplier: true } }, warehouse: true },
        orderBy: { receivedAt: 'asc' },
      }),
      this.prisma.supplierBill.findMany({
        where: {
          AND: supplierBillWhere(context),
          tenantId: context.tenantId,
          outstandingMinor: { gt: 0 },
          dueDate: { lt: startOfDay(asOfDate) },
          status: SupplierBillStatus.POSTED,
        },
        include: { supplier: true },
        orderBy: { dueDate: 'asc' },
      }),
    ]);

    return {
      period: this.reportPeriod(query),
      approvalQueue: approvalQueue.map((order) => ({
        purchaseOrderId: order.id,
        reference: order.reference,
        supplierName: order.supplier.name,
        warehouseName: order.warehouse.name,
        grandTotalMinor: order.grandTotalMinor,
        createdAt: order.createdAt,
      })),
      receivingQueue: receivingQueue.map((order) => ({
        purchaseOrderId: order.id,
        reference: order.reference,
        supplierName: order.supplier.name,
        warehouseName: order.warehouse.name,
        status: order.status,
        expectedDate: order.expectedDate,
        grandTotalMinor: order.grandTotalMinor,
        createdAt: order.createdAt,
      })),
      receivedNotBilled: receivedNotBilled.map((receipt) => ({
        purchaseReceiptId: receipt.id,
        reference: receipt.reference,
        purchaseOrderReference: receipt.purchaseOrder.reference,
        supplierName: receipt.purchaseOrder.supplier.name,
        warehouseName: receipt.warehouse.name,
        receivedAt: receipt.receivedAt,
      })),
      overduePayables: overduePayables.map((bill) => ({
        supplierBillId: bill.id,
        reference: bill.reference,
        supplierName: bill.supplier.name,
        dueDate: bill.dueDate,
        outstandingMinor: bill.outstandingMinor,
        daysOverdue: Math.max(0, this.daysBetween(bill.dueDate, asOfDate)),
      })),
    };
  }

  listOrders(context: TenantContext) {
    return this.prisma.purchaseOrder.findMany({
      where: { AND: purchaseOrderWhere(context), tenantId: context.tenantId },
      include: this.orderInclude(),
      orderBy: { createdAt: 'desc' },
    });
  }

  async searchOrders(context: TenantContext, query: SearchPurchaseOrdersQueryDto) {
    const pagination = paginationFromQuery(query);
    const contains = { contains: query.search, mode: Prisma.QueryMode.insensitive };
    const where: Prisma.PurchaseOrderWhereInput = {
      tenantId: context.tenantId,
      AND: [purchaseOrderWhere(context), purchaseOrderViewWhere[query.view ?? 'all']],
      ...(query.search
        ? {
            OR: [
              { reference: contains },
              { supplier: { OR: [{ name: contains }, { code: contains }] } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        select: {
          id: true,
          reference: true,
          status: true,
          approvalStatus: true,
          currencyCode: true,
          grandTotalMinor: true,
          createdAt: true,
          supplier: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
        },
        // The id keeps the order steady when two records share a time.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);

    return paginatedResponse(items, pagination, total);
  }

  async getOrder(context: TenantContext, orderId: string) {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { AND: purchaseOrderWhere(context), id: orderId, tenantId: context.tenantId },
      include: this.orderInclude(),
    });

    if (!order) {
      throw new NotFoundException('Purchase order not found for this tenant.');
    }

    return order;
  }

  listSupplierBills(context: TenantContext) {
    return this.prisma.supplierBill.findMany({
      where: { AND: supplierBillWhere(context), tenantId: context.tenantId },
      include: this.supplierBillInclude(),
      orderBy: { billDate: 'desc' },
    });
  }

  async getSupplierBill(context: TenantContext, billId: string) {
    const bill = await this.prisma.supplierBill.findFirst({
      where: { AND: supplierBillWhere(context), id: billId, tenantId: context.tenantId },
      include: this.supplierBillInclude(),
    });

    if (!bill) {
      throw new NotFoundException('Supplier bill not found for this tenant.');
    }

    return bill;
  }

  listSupplierPayments(context: TenantContext) {
    return this.prisma.supplierPayment.findMany({
      where: { AND: supplierPaymentWhere(context), tenantId: context.tenantId },
      include: this.supplierPaymentInclude(),
      orderBy: { paymentDate: 'desc' },
    });
  }

  async getSupplierPayment(context: TenantContext, paymentId: string) {
    const payment = await this.prisma.supplierPayment.findFirst({
      where: { AND: supplierPaymentWhere(context), id: paymentId, tenantId: context.tenantId },
      include: this.supplierPaymentInclude(),
    });

    if (!payment) {
      throw new NotFoundException('Supplier payment not found for this tenant.');
    }

    return payment;
  }

  async postSupplierBill(context: TenantContext, billId: string, dto: PostSupplierBillDto) {
    const postedAt = dto.postedAt ? new Date(dto.postedAt) : new Date();

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const bill = await tx.supplierBill.findFirst({
          where: { AND: supplierBillWhere(context), id: billId, tenantId: context.tenantId },
          include: { lines: true },
        });

        if (!bill) {
          throw new NotFoundException('Supplier bill not found for this tenant.');
        }

        if (bill.status === SupplierBillStatus.POSTED) {
          const postedBill = await tx.supplierBill.findFirstOrThrow({
            where: { AND: supplierBillWhere(context), id: bill.id, tenantId: context.tenantId },
            include: this.supplierBillInclude(),
          });
          const journal = await tx.journal.findFirst({
            where: {
              tenantId: context.tenantId,
              sourceType: 'BILL',
              sourceId: bill.id,
            },
            include: {
              period: true,
              lines: { include: { account: true, partner: true, product: true } },
            },
          });

          return { supplierBill: postedBill, journal };
        }

        if (bill.status !== SupplierBillStatus.DRAFT) {
          throw new BadRequestException('Only draft supplier bills can be posted.');
        }

        if (bill.lines.length === 0) {
          throw new BadRequestException(
            'Supplier bill must have at least one line before posting.',
          );
        }

        if (bill.grandTotalMinor <= 0 || bill.outstandingMinor !== bill.grandTotalMinor) {
          throw new BadRequestException('Supplier bill totals are not ready for posting.');
        }

        this.assertPostingDateOrder(bill.billDate, postedAt);

        // Posting the supplier bill and payable journal together keeps AP reports ledger-backed.
        const journal = await this.finance.createPostedSupplierBillJournal(context, bill, tx);

        const updateResult = await tx.supplierBill.updateMany({
          where: {
            AND: supplierBillWhere(context),
            id: bill.id,
            tenantId: context.tenantId,
            status: SupplierBillStatus.DRAFT,
          },
          data: {
            status: SupplierBillStatus.POSTED,
            postedAt,
          },
        });

        if (updateResult.count !== 1) {
          throw new BadRequestException('Supplier bill changed while posting. Please retry.');
        }

        const postedBill = await tx.supplierBill.findFirstOrThrow({
          where: { AND: supplierBillWhere(context), id: bill.id, tenantId: context.tenantId },
          include: this.supplierBillInclude(),
        });

        await this.recordSupplierBillAudit(tx, context, bill.id, 'SUPPLIER_BILL_POSTED', {
          reference: bill.reference,
          purchaseReceiptId: bill.purchaseReceiptId,
          purchaseOrderId: bill.purchaseOrderId,
          supplierId: bill.supplierId,
          postedAt: postedAt.toISOString(),
          grandTotalMinor: bill.grandTotalMinor,
          journalId: journal.id,
          journalReference: journal.reference,
          note: dto.note,
        });

        return { supplierBill: postedBill, journal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async recordSupplierPayment(
    context: TenantContext,
    billId: string,
    dto: RecordSupplierPaymentDto,
  ) {
    assertMoneyMinor(dto.amountMinor, 'Payment amount');
    const paymentDate = dto.paymentDate ? new Date(dto.paymentDate) : new Date();

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const bill = await tx.supplierBill.findFirst({
          where: { AND: supplierBillWhere(context), id: billId, tenantId: context.tenantId },
        });

        if (!bill) {
          throw new NotFoundException('Supplier bill not found for this tenant.');
        }

        if (bill.status !== SupplierBillStatus.POSTED) {
          throw new BadRequestException('Only posted supplier bills can be paid.');
        }

        if (bill.outstandingMinor <= 0) {
          throw new BadRequestException('Supplier bill has no outstanding balance.');
        }

        if (dto.amountMinor > bill.outstandingMinor) {
          throw new BadRequestException('Supplier payment cannot exceed outstanding bill balance.');
        }

        if (isEarlierAccountingDate(paymentDate, bill.billDate)) {
          throw new BadRequestException('Payment date cannot be before bill date.');
        }

        const reference = dto.reference.toUpperCase();
        const duplicateReference = await tx.supplierPayment.findUnique({
          where: {
            AND: supplierPaymentWhere(context),
            tenantId_reference: {
              tenantId: context.tenantId,
              reference,
            },
          },
        });

        if (duplicateReference) {
          throw new BadRequestException(
            'Supplier payment reference already exists for this tenant.',
          );
        }

        const nextOutstandingMinor = bill.outstandingMinor - dto.amountMinor;
        const nextPaymentStatus =
          nextOutstandingMinor === 0
            ? SupplierBillPaymentStatus.PAID
            : SupplierBillPaymentStatus.PARTIALLY_PAID;

        const payment = await tx.supplierPayment.create({
          data: {
            tenantId: context.tenantId,
            reference,
            supplierId: bill.supplierId,
            bankAccountId: dto.bankAccountId,
            paymentDate,
            method: dto.method ?? SupplierPaymentMethod.BANK_TRANSFER,
            currencyCode: bill.currencyCode,
            amountMinor: dto.amountMinor,
            unappliedMinor: 0,
            note: dto.note,
            allocations: {
              create: {
                tenantId: context.tenantId,
                supplierBillId: bill.id,
                amountMinor: dto.amountMinor,
              },
            },
          },
          include: this.supplierPaymentInclude(),
        });

        // The AP settlement and cash/bank journal are part of the same payment decision.
        const journal = await this.finance.createPostedSupplierPaymentJournal(context, payment, tx);

        const billUpdate = await tx.supplierBill.updateMany({
          where: {
            AND: supplierBillWhere(context),
            id: bill.id,
            tenantId: context.tenantId,
            outstandingMinor: bill.outstandingMinor,
          },
          data: {
            outstandingMinor: nextOutstandingMinor,
            paymentStatus: nextPaymentStatus,
          },
        });

        if (billUpdate.count !== 1) {
          throw new BadRequestException(
            'Supplier bill balance changed while recording payment. Please retry.',
          );
        }

        const updatedBill = await tx.supplierBill.findFirstOrThrow({
          where: { AND: supplierBillWhere(context), id: bill.id, tenantId: context.tenantId },
          include: this.supplierBillInclude(),
        });

        await this.recordSupplierBillAudit(tx, context, bill.id, 'SUPPLIER_PAYMENT_RECORDED', {
          supplierBillReference: bill.reference,
          paymentId: payment.id,
          paymentReference: payment.reference,
          journalId: journal.id,
          journalReference: journal.reference,
          amountMinor: dto.amountMinor,
          outstandingMinor: updatedBill.outstandingMinor,
        });

        return { supplierBill: updatedBill, payment, journal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async reverseSupplierPayment(context: TenantContext, paymentId: string, dto: ReversePaymentDto) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const payment = await tx.supplierPayment.findFirst({
          where: { AND: supplierPaymentWhere(context), id: paymentId, tenantId: context.tenantId },
          include: { allocations: { include: { supplierBill: true } } },
        });

        if (!payment) {
          throw new NotFoundException('Supplier payment not found for this tenant.');
        }

        if (payment.status === SupplierPaymentStatus.VOIDED) {
          throw new BadRequestException('This payment was already reversed.');
        }

        const journal = await this.finance.reversePaymentJournal(
          context,
          payment,
          BankReconciliationMatchedEntityType.SUPPLIER_PAYMENT,
          dto.reason,
          tx,
        );

        for (const { amountMinor, supplierBill } of payment.allocations) {
          const outstandingMinor = supplierBill.outstandingMinor + amountMinor;
          await tx.supplierBill.update({
            where: { AND: supplierBillWhere(context), id: supplierBill.id },
            data: {
              outstandingMinor,
              paymentStatus:
                outstandingMinor === supplierBill.grandTotalMinor
                  ? SupplierBillPaymentStatus.UNPAID
                  : SupplierBillPaymentStatus.PARTIALLY_PAID,
            },
          });

          await this.recordSupplierBillAudit(
            tx,
            context,
            supplierBill.id,
            'SUPPLIER_PAYMENT_REVERSED',
            {
              supplierBillReference: supplierBill.reference,
              paymentId: payment.id,
              paymentReference: payment.reference,
              journalId: journal.id,
              journalReference: journal.reference,
              amountMinor,
              outstandingMinor,
              reason: dto.reason,
            },
          );
        }

        // The payment stays on record. It only stops counting.
        const reversedPayment = await tx.supplierPayment.update({
          where: { AND: supplierPaymentWhere(context), id: payment.id },
          data: {
            status: SupplierPaymentStatus.VOIDED,
            voidedAt: new Date(),
            voidedByUserId: context.userId,
            voidReason: dto.reason,
          },
          include: this.supplierPaymentInclude(),
        });

        return { payment: reversedPayment, journal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async createOrder(context: TenantContext, dto: CreatePurchaseOrderDto) {
    const orderDate = dto.orderDate ? new Date(dto.orderDate) : new Date();
    const expectedDate = dto.expectedDate ? new Date(dto.expectedDate) : undefined;

    this.assertDateOrder(orderDate, expectedDate);

    return postingTransaction(this.prisma, context, async (tx) => {
      await this.assertSupplier(context, dto.supplierId, tx);
      await this.assertBranch(context, dto.branchId, tx);
      await this.assertWarehouse(context, dto.warehouseId, tx, dto.branchId);

      const lineDrafts = await this.buildLineDrafts(context, dto.lines, orderDate, tx);
      const totals = this.calculateTotals(lineDrafts);
      const currencyCode = await this.tenantTransactionCurrency(context, tx, dto.currencyCode);

      const order = await tx.purchaseOrder.create({
        data: {
          tenantId: context.tenantId,
          reference: await nextDocumentReference(tx, context.tenantId, 'PURCHASE_ORDER'),
          supplierId: dto.supplierId,
          branchId: dto.branchId,
          warehouseId: dto.warehouseId,
          orderDate,
          expectedDate,
          currencyCode,
          subtotalMinor: totals.subtotalMinor,
          taxTotalMinor: totals.taxTotalMinor,
          grandTotalMinor: totals.grandTotalMinor,
          createdByUserId: context.userId,
          lines: { create: lineDrafts },
        },
        include: this.orderInclude(),
      });

      await this.recordOrderAudit(tx, context, order.id, 'PURCHASE_ORDER_CREATED', {
        reference: order.reference,
        supplierId: order.supplierId,
        grandTotalMinor: order.grandTotalMinor,
      });

      return order;
    });
  }

  async updateDraftOrder(context: TenantContext, orderId: string, dto: UpdatePurchaseOrderDto) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const order = await tx.purchaseOrder.findFirst({
        where: { AND: purchaseOrderWhere(context), id: orderId, tenantId: context.tenantId },
        include: { lines: true },
      });

      if (!order) {
        throw new NotFoundException('Purchase order not found for this tenant.');
      }

      if (order.status !== PurchaseOrderStatus.DRAFT) {
        throw new BadRequestException('Only draft purchase orders can be updated.');
      }

      const supplierId = dto.supplierId ?? order.supplierId;
      const branchId = dto.branchId ?? order.branchId;
      const warehouseId = dto.warehouseId ?? order.warehouseId;
      const orderDate = dto.orderDate ? new Date(dto.orderDate) : order.orderDate;
      const expectedDate = dto.expectedDate ? new Date(dto.expectedDate) : order.expectedDate;

      this.assertDateOrder(orderDate, expectedDate ?? undefined);
      await this.assertSupplier(context, supplierId, tx);
      await this.assertBranch(context, branchId, tx);
      await this.assertWarehouse(context, warehouseId, tx, branchId);

      let totals = {
        subtotalMinor: order.subtotalMinor,
        taxTotalMinor: order.taxTotalMinor,
        grandTotalMinor: order.grandTotalMinor,
      };

      if (dto.lines) {
        const lineDrafts = await this.buildLineDrafts(context, dto.lines, orderDate, tx);
        totals = this.calculateTotals(lineDrafts);

        await tx.purchaseOrderLine.deleteMany({
          where: {
            AND: purchaseOrderLineWhere(context),
            purchaseOrderId: order.id,
            tenantId: context.tenantId,
          },
        });
        await tx.purchaseOrderLine.createMany({
          data: lineDrafts.map((line) => ({ ...line, purchaseOrderId: order.id })),
        });
      }

      const updatedOrder = await tx.purchaseOrder.update({
        where: { AND: purchaseOrderWhere(context), id: order.id },
        data: {
          supplierId,
          branchId,
          warehouseId,
          orderDate,
          expectedDate,
          currencyCode: dto.currencyCode
            ? await this.tenantTransactionCurrency(context, tx, dto.currencyCode)
            : order.currencyCode,
          subtotalMinor: totals.subtotalMinor,
          taxTotalMinor: totals.taxTotalMinor,
          grandTotalMinor: totals.grandTotalMinor,
        },
        include: this.orderInclude(),
      });

      await this.recordOrderAudit(tx, context, order.id, 'PURCHASE_ORDER_UPDATED', {
        reference: updatedOrder.reference,
      });

      return updatedOrder;
    });
  }

  async submitOrder(context: TenantContext, orderId: string) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const order = await tx.purchaseOrder.findFirst({
        where: { AND: purchaseOrderWhere(context), id: orderId, tenantId: context.tenantId },
        include: { lines: true },
      });

      if (!order) {
        throw new NotFoundException('Purchase order not found for this tenant.');
      }

      if (order.status !== PurchaseOrderStatus.DRAFT) {
        throw new BadRequestException('Only draft purchase orders can be submitted.');
      }

      if (order.lines.length === 0) {
        throw new BadRequestException('Purchase order must have at least one line.');
      }

      const updatedOrder = await tx.purchaseOrder.update({
        where: { AND: purchaseOrderWhere(context), id: order.id },
        data: {
          status: PurchaseOrderStatus.AWAITING_APPROVAL,
          approvalStatus: PurchaseOrderApprovalStatus.PENDING,
        },
        include: this.orderInclude(),
      });

      await this.recordOrderAudit(tx, context, order.id, 'PURCHASE_ORDER_SUBMITTED', {
        reference: updatedOrder.reference,
      });

      return updatedOrder;
    });
  }

  async cancelOrder(context: TenantContext, orderId: string, dto: CancelOrderDto = {}) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const order = await tx.purchaseOrder.findFirst({
          where: { AND: purchaseOrderWhere(context), id: orderId, tenantId: context.tenantId },
          include: { lines: true },
        });

        if (!order) {
          throw new NotFoundException('Purchase order not found for this tenant.');
        }

        const notApprovedYet =
          order.status === PurchaseOrderStatus.DRAFT ||
          order.status === PurchaseOrderStatus.AWAITING_APPROVAL;

        if (
          !notApprovedYet &&
          order.status !== PurchaseOrderStatus.APPROVED &&
          order.status !== PurchaseOrderStatus.PARTIALLY_RECEIVED
        ) {
          throw new BadRequestException('This order has nothing left to cancel.');
        }

        if (!notApprovedYet && !dto.reason) {
          throw new BadRequestException('Enter a reason for cancelling an approved order.');
        }

        for (const line of order.lines) {
          await tx.purchaseOrderLine.update({
            where: { AND: purchaseOrderLineWhere(context), id: line.id },
            data: { cancelledQty: line.baseQty.minus(line.receivedQty) },
          });
        }

        const partArrived = order.lines.some((line) => line.receivedQty.gt(0));

        const updatedOrder = await tx.purchaseOrder.update({
          where: { AND: purchaseOrderWhere(context), id: order.id },
          data: {
            // Whatever arrived still has to be billed, so that order is closed, not cancelled.
            status: partArrived ? PurchaseOrderStatus.CLOSED : PurchaseOrderStatus.CANCELLED,
            approvalStatus: notApprovedYet
              ? PurchaseOrderApprovalStatus.NOT_REQUIRED
              : order.approvalStatus,
            cancelledAt: new Date(),
            cancelReason: dto.reason || null,
          },
          include: this.orderInclude(),
        });

        await this.recordOrderAudit(
          tx,
          context,
          order.id,
          partArrived ? 'PURCHASE_ORDER_CLOSED' : 'PURCHASE_ORDER_CANCELLED',
          { reference: updatedOrder.reference, reason: dto.reason || null },
        );

        return updatedOrder;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  approveOrder(context: TenantContext, orderId: string, dto: DecidePurchaseOrderDto) {
    return this.decideOrder(context, orderId, PurchaseOrderApprovalDecision.APPROVED, dto);
  }

  rejectOrder(context: TenantContext, orderId: string, dto: DecidePurchaseOrderDto) {
    return this.decideOrder(context, orderId, PurchaseOrderApprovalDecision.REJECTED, dto);
  }

  returnOrder(context: TenantContext, orderId: string, dto: DecidePurchaseOrderDto) {
    return this.decideOrder(context, orderId, PurchaseOrderApprovalDecision.RETURNED, dto);
  }

  async receiveOrder(context: TenantContext, orderId: string, dto: ReceivePurchaseOrderDto) {
    const receivedAt = dto.receivedAt ? new Date(dto.receivedAt) : new Date();

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const order = await tx.purchaseOrder.findFirst({
          where: { AND: purchaseOrderWhere(context), id: orderId, tenantId: context.tenantId },
          include: { lines: { include: { product: true } } },
        });

        if (!order) {
          throw new NotFoundException('Purchase order not found for this tenant.');
        }

        if (
          order.status !== PurchaseOrderStatus.APPROVED &&
          order.status !== PurchaseOrderStatus.PARTIALLY_RECEIVED
        ) {
          throw new BadRequestException('Only approved purchase orders can receive goods.');
        }

        const reference = dto.reference.toUpperCase();
        const duplicateReceipt = await tx.purchaseReceipt.findUnique({
          where: {
            AND: purchaseReceiptWhere(context),
            tenantId_reference: {
              tenantId: context.tenantId,
              reference,
            },
          },
        });

        if (duplicateReceipt) {
          throw new BadRequestException(
            'Purchase receipt reference already exists for this tenant.',
          );
        }

        const receipt = await tx.purchaseReceipt.create({
          data: {
            tenantId: context.tenantId,
            reference,
            purchaseOrderId: order.id,
            warehouseId: order.warehouseId,
            receivedAt,
            postedByUserId: context.userId,
            note: dto.note,
          },
        });

        const linesById = new Map(order.lines.map((line) => [line.id, line]));
        const seenLineIds = new Set<string>();

        for (const line of dto.lines) {
          if (seenLineIds.has(line.purchaseOrderLineId)) {
            throw new BadRequestException('Receipt cannot repeat the same purchase order line.');
          }
          seenLineIds.add(line.purchaseOrderLineId);

          const orderLine = linesById.get(line.purchaseOrderLineId);
          if (!orderLine) {
            throw new BadRequestException(
              'Receipt line must belong to the selected purchase order.',
            );
          }

          const receivedQty = new Prisma.Decimal(line.receivedQty);
          if (receivedQty.lte(0)) {
            throw new BadRequestException('Received quantity must be greater than zero.');
          }

          const remainingQty = orderLine.baseQty
            .minus(orderLine.receivedQty)
            .minus(orderLine.cancelledQty);
          if (receivedQty.gt(remainingQty)) {
            throw new BadRequestException(
              `Received quantity exceeds remaining ordered quantity for ${orderLine.product.sku}.`,
            );
          }

          const existingBalance = await tx.stockBalance.findUnique({
            where: {
              AND: warehouseRecordWhere(context),
              tenantId_productId_warehouseId: {
                tenantId: context.tenantId,
                productId: orderLine.productId,
                warehouseId: order.warehouseId,
              },
            },
          });

          const nextOnHandQty = (existingBalance?.onHandQty ?? DECIMAL_ZERO).plus(receivedQty);

          if (existingBalance) {
            const updateResult = await tx.stockBalance.updateMany({
              where: {
                AND: warehouseRecordWhere(context),
                id: existingBalance.id,
                version: existingBalance.version,
              },
              data: {
                onHandQty: nextOnHandQty,
                version: { increment: 1 },
              },
            });

            if (updateResult.count !== 1) {
              throw new BadRequestException(
                'Stock balance changed while receiving purchase order. Please retry.',
              );
            }
          } else {
            await tx.stockBalance.create({
              data: {
                tenantId: context.tenantId,
                productId: orderLine.productId,
                warehouseId: order.warehouseId,
                onHandQty: nextOnHandQty,
              },
            });
          }

          await tx.purchaseOrderLine.update({
            where: { AND: purchaseOrderLineWhere(context), id: orderLine.id },
            data: { receivedQty: orderLine.receivedQty.plus(receivedQty) },
          });

          await tx.purchaseReceiptLine.create({
            data: {
              tenantId: context.tenantId,
              purchaseReceiptId: receipt.id,
              purchaseOrderLineId: orderLine.id,
              productId: orderLine.productId,
              quantity: receivedQty,
            },
          });

          await tx.stockMovement.create({
            data: {
              tenantId: context.tenantId,
              productId: orderLine.productId,
              warehouseId: order.warehouseId,
              movementType: StockMovementType.RECEIPT,
              quantityDelta: receivedQty,
              sourceType: 'purchase_receipt',
              sourceId: receipt.id,
              reason: dto.note ?? `Purchase order ${order.reference} received.`,
              postedByUserId: context.userId,
            },
          });
        }

        const refreshedLines = await tx.purchaseOrderLine.findMany({
          where: {
            AND: purchaseOrderLineWhere(context),
            tenantId: context.tenantId,
            purchaseOrderId: order.id,
          },
        });
        const allLinesReceived = refreshedLines.every((line) =>
          line.receivedQty.plus(line.cancelledQty).gte(line.baseQty),
        );

        const updatedOrder = await tx.purchaseOrder.update({
          where: { AND: purchaseOrderWhere(context), id: order.id },
          data: {
            status: allLinesReceived
              ? PurchaseOrderStatus.RECEIVED
              : PurchaseOrderStatus.PARTIALLY_RECEIVED,
          },
          include: this.orderInclude(),
        });

        const postedReceipt = await tx.purchaseReceipt.findUniqueOrThrow({
          where: { AND: purchaseReceiptWhere(context), id: receipt.id },
          include: {
            warehouse: true,
            lines: { include: { product: true, purchaseOrderLine: true } },
          },
        });

        await this.recordOrderAudit(tx, context, order.id, 'PURCHASE_ORDER_RECEIVED', {
          reference: order.reference,
          receiptId: receipt.id,
          receiptReference: receipt.reference,
          fullyReceived: allLinesReceived,
        });

        return { order: updatedOrder, receipt: postedReceipt };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async generateSupplierBillFromReceipt(
    context: TenantContext,
    receiptId: string,
    dto: GenerateSupplierBillDto,
  ) {
    const billDate = dto.billDate ? new Date(dto.billDate) : new Date();

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const receipt = await tx.purchaseReceipt.findFirst({
          where: { AND: purchaseReceiptWhere(context), id: receiptId, tenantId: context.tenantId },
          include: {
            purchaseOrder: { include: { supplier: true } },
            lines: { include: { product: true, purchaseOrderLine: true } },
          },
        });

        if (!receipt) {
          throw new NotFoundException('Purchase receipt not found for this tenant.');
        }

        if (receipt.status !== PurchaseReceiptStatus.POSTED) {
          throw new BadRequestException('Only posted purchase receipts can be billed.');
        }

        const duplicateReceiptBill = await tx.supplierBill.findUnique({
          where: {
            AND: supplierBillWhere(context),
            tenantId_purchaseReceiptId: {
              tenantId: context.tenantId,
              purchaseReceiptId: receipt.id,
            },
          },
        });

        if (duplicateReceiptBill) {
          throw new BadRequestException('This purchase receipt already has a supplier bill.');
        }

        const dueDate = dto.dueDate
          ? new Date(dto.dueDate)
          : this.addDays(billDate, receipt.purchaseOrder.supplier.paymentTermsDays);
        this.assertBillDateOrder(billDate, dueDate);

        // Separate receipts share the purchase order's rounding remainder.
        await tx.$queryRaw`SELECT "id" FROM "PurchaseOrder"
          WHERE "tenantId" = ${context.tenantId} AND "id" = ${receipt.purchaseOrderId} FOR UPDATE`;
        const lineDrafts: SupplierBillLineDraft[] = [];
        const allocations = new Map<
          string,
          { quantity: Prisma.Decimal; subtotalMinor: number; taxMinor: number }
        >();

        for (const receiptLine of receipt.lines) {
          const billQty = receiptLine.quantity.minus(receiptLine.billedQty);
          if (billQty.lte(0)) {
            continue;
          }

          const orderLine = receiptLine.purchaseOrderLine;
          if (orderLine.baseQty.lte(0)) {
            throw new BadRequestException(
              'Purchase order line quantity must be greater than zero.',
            );
          }

          let allocated = allocations.get(orderLine.id);
          if (!allocated) {
            const previous = await tx.supplierBillLine.aggregate({
              where: { tenantId: context.tenantId, purchaseOrderLineId: orderLine.id },
              _sum: { quantity: true, lineSubtotalMinor: true, taxTotalMinor: true },
            });
            allocated = {
              quantity: previous._sum.quantity ?? new Prisma.Decimal(0),
              subtotalMinor: previous._sum.lineSubtotalMinor ?? 0,
              taxMinor: previous._sum.taxTotalMinor ?? 0,
            };
          }
          const lineSubtotalMinor = allocateMinorAmount(
            orderLine.lineSubtotalMinor,
            billQty,
            orderLine.baseQty,
            allocated.quantity,
            allocated.subtotalMinor,
          );
          const taxTotalMinor = allocateMinorAmount(
            orderLine.taxTotalMinor,
            billQty,
            orderLine.baseQty,
            allocated.quantity,
            allocated.taxMinor,
          );
          allocations.set(orderLine.id, {
            quantity: allocated.quantity.plus(billQty),
            subtotalMinor: allocated.subtotalMinor + lineSubtotalMinor,
            taxMinor: allocated.taxMinor + taxTotalMinor,
          });

          lineDrafts.push({
            tenantId: context.tenantId,
            purchaseOrderLineId: orderLine.id,
            purchaseReceiptLineId: receiptLine.id,
            productId: receiptLine.productId,
            descriptionSnapshot: orderLine.descriptionSnapshot,
            quantity: billQty,
            unitCostMinor: orderLine.unitCostMinor,
            taxCodeId: orderLine.taxCodeId,
            lineSubtotalMinor,
            taxTotalMinor,
            lineTotalMinor: lineSubtotalMinor + taxTotalMinor,
          });

          await tx.purchaseReceiptLine.update({
            where: { id: receiptLine.id },
            data: { billedQty: receiptLine.billedQty.plus(billQty) },
          });
        }

        if (lineDrafts.length === 0) {
          throw new BadRequestException('There are no unbilled receipt quantities to bill.');
        }

        const totals = this.calculateTotals(lineDrafts);
        if (totals.grandTotalMinor <= 0) {
          throw new BadRequestException('Supplier bill total must be greater than zero.');
        }

        const bill = await tx.supplierBill.create({
          data: {
            tenantId: context.tenantId,
            reference: await nextDocumentReference(tx, context.tenantId, 'SUPPLIER_BILL'),
            supplierInvoiceReference: dto.supplierInvoiceReference,
            supplierId: receipt.purchaseOrder.supplierId,
            purchaseOrderId: receipt.purchaseOrderId,
            purchaseReceiptId: receipt.id,
            billDate,
            dueDate,
            currencyCode: receipt.purchaseOrder.currencyCode,
            subtotalMinor: totals.subtotalMinor,
            taxTotalMinor: totals.taxTotalMinor,
            grandTotalMinor: totals.grandTotalMinor,
            outstandingMinor: totals.grandTotalMinor,
            lines: { create: lineDrafts },
          },
          include: this.supplierBillInclude(),
        });

        await this.recordSupplierBillAudit(
          tx,
          context,
          bill.id,
          'SUPPLIER_BILL_GENERATED_FROM_RECEIPT',
          {
            reference: bill.reference,
            purchaseReceiptId: receipt.id,
            purchaseReceiptReference: receipt.reference,
            purchaseOrderId: receipt.purchaseOrderId,
            supplierId: receipt.purchaseOrder.supplierId,
            grandTotalMinor: bill.grandTotalMinor,
          },
        );

        return bill;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async decideOrder(
    context: TenantContext,
    orderId: string,
    decision: PurchaseOrderApprovalDecision,
    dto: DecidePurchaseOrderDto,
  ) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const order = await tx.purchaseOrder.findFirst({
        where: { AND: purchaseOrderWhere(context), id: orderId, tenantId: context.tenantId },
        include: { lines: true },
      });

      if (!order) {
        throw new NotFoundException('Purchase order not found for this tenant.');
      }

      if (
        order.status !== PurchaseOrderStatus.AWAITING_APPROVAL ||
        order.approvalStatus !== PurchaseOrderApprovalStatus.PENDING
      ) {
        throw new BadRequestException(
          'Only pending purchase orders can receive approval decisions.',
        );
      }

      const nextState = this.nextApprovalState(decision);

      await tx.purchaseOrderApprovalEvent.create({
        data: {
          tenantId: context.tenantId,
          purchaseOrderId: order.id,
          decision,
          decidedByUserId: context.userId,
          decisionNote: dto.decisionNote,
        },
      });

      const updatedOrder = await tx.purchaseOrder.update({
        where: { AND: purchaseOrderWhere(context), id: order.id },
        data: {
          status: nextState.status,
          approvalStatus: nextState.approvalStatus,
        },
        include: this.orderInclude(),
      });

      await this.recordOrderAudit(tx, context, order.id, `PURCHASE_ORDER_${decision}`, {
        reference: order.reference,
        decision,
        decisionNote: dto.decisionNote,
      });

      return updatedOrder;
    });
  }

  private nextApprovalState(decision: PurchaseOrderApprovalDecision) {
    if (decision === PurchaseOrderApprovalDecision.APPROVED) {
      return {
        status: PurchaseOrderStatus.APPROVED,
        approvalStatus: PurchaseOrderApprovalStatus.APPROVED,
      };
    }

    if (decision === PurchaseOrderApprovalDecision.REJECTED) {
      return {
        status: PurchaseOrderStatus.REJECTED,
        approvalStatus: PurchaseOrderApprovalStatus.REJECTED,
      };
    }

    return {
      status: PurchaseOrderStatus.DRAFT,
      approvalStatus: PurchaseOrderApprovalStatus.RETURNED,
    };
  }

  private async buildLineDrafts(
    context: TenantContext,
    lines: PurchaseOrderLineInput[],
    orderDate: Date,
    tx: Prisma.TransactionClient,
  ) {
    const drafts = [];

    for (const line of lines) {
      const product = await tx.product.findFirst({
        where: { id: line.productId, tenantId: context.tenantId, isActive: true },
        include: { baseUnit: true },
      });

      if (!product) {
        throw new NotFoundException('Product not found for this tenant.');
      }

      const unitId = line.unitId ?? product.baseUnitId;
      const unit = await tx.unitOfMeasure.findFirst({
        where: { id: unitId, tenantId: context.tenantId, isActive: true },
      });

      if (!unit) {
        throw new NotFoundException('Unit of measure not found for this tenant.');
      }

      const orderedQty = assertStoredQuantity(line.orderedQty);
      const baseQty = await this.toBaseQuantity(
        context,
        product.id,
        product.baseUnitId,
        unitId,
        orderedQty,
        tx,
      );
      const lineSubtotalMinor = lineAmountMinor(line.unitCostMinor, orderedQty);
      const taxTotalMinor = await lineTaxMinor(
        tx,
        context.tenantId,
        line.taxCodeId,
        orderDate,
        lineSubtotalMinor,
      );

      drafts.push({
        tenantId: context.tenantId,
        productId: product.id,
        descriptionSnapshot: product.name,
        orderedQty,
        unitId,
        baseQty,
        unitCostMinor: line.unitCostMinor,
        taxCodeId: line.taxCodeId,
        lineSubtotalMinor,
        taxTotalMinor,
        lineTotalMinor: lineSubtotalMinor + taxTotalMinor,
      });
    }

    return drafts;
  }

  private calculateTotals(
    lines: Array<{ lineSubtotalMinor: number; taxTotalMinor: number; lineTotalMinor: number }>,
  ) {
    return documentTotals(lines);
  }

  private orderInclude() {
    return {
      supplier: true,
      branch: true,
      warehouse: true,
      createdByUser: { select: { id: true, email: true, displayName: true } },
      lines: { include: { product: true, unit: true, taxCode: true } },
      receipts: {
        include: { warehouse: true, supplierBill: true, lines: { include: { product: true } } },
        orderBy: { receivedAt: 'desc' as const },
      },
      approvalEvents: {
        include: { decidedByUser: { select: { id: true, email: true, displayName: true } } },
        orderBy: { createdAt: 'desc' as const },
      },
    };
  }

  private supplierBillInclude() {
    return {
      supplier: true,
      purchaseOrder: { include: { branch: true, warehouse: true } },
      purchaseReceipt: { include: { warehouse: true } },
      paymentAllocations: { include: { supplierPayment: true } },
      lines: {
        include: {
          product: true,
          taxCode: true,
          purchaseOrderLine: true,
          purchaseReceiptLine: true,
        },
      },
    };
  }

  private supplierPaymentInclude() {
    return {
      supplier: true,
      bankAccount: true,
      allocations: {
        include: {
          supplierBill: true,
        },
      },
    };
  }

  private buildReportDateRange(query: PurchasingReportQueryDto): PurchasingReportDateRange {
    const startDate = query.startDate ? new Date(query.startDate) : undefined;
    const endDate = query.endDate ? new Date(query.endDate) : undefined;

    if (startDate && endDate && startDate > endDate) {
      throw new BadRequestException('Report start date cannot be after end date.');
    }

    if (!startDate && !endDate) {
      return {};
    }

    const filter = {
      ...(startDate ? { gte: startDate } : {}),
      ...(query.endDate ? { lt: startOfNextDay(query.endDate) } : {}),
    };

    return {
      createdAt: filter,
      receivedAt: filter,
      billDate: filter,
      paymentDate: filter,
    };
  }

  private reportPeriod(query: PurchasingReportQueryDto) {
    return {
      startDate: query.startDate ?? null,
      endDate: query.endDate ?? null,
      asOfDate: query.asOfDate ?? null,
    };
  }

  private daysBetween(startDate: Date, endDate: Date) {
    const millisecondsPerDay = 24 * 60 * 60 * 1000;
    const startUtc = Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth(),
      startDate.getUTCDate(),
    );
    const endUtc = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate());

    return Math.floor((endUtc - startUtc) / millisecondsPerDay);
  }

  private addToAgingBucket(
    buckets: {
      currentMinor: number;
      days1To30Minor: number;
      days31To60Minor: number;
      days61To90Minor: number;
      over90Minor: number;
    },
    daysOverdue: number,
    outstandingMinor: number,
  ) {
    if (daysOverdue <= 0) {
      buckets.currentMinor += outstandingMinor;
      return;
    }

    if (daysOverdue <= 30) {
      buckets.days1To30Minor += outstandingMinor;
      return;
    }

    if (daysOverdue <= 60) {
      buckets.days31To60Minor += outstandingMinor;
      return;
    }

    if (daysOverdue <= 90) {
      buckets.days61To90Minor += outstandingMinor;
      return;
    }

    buckets.over90Minor += outstandingMinor;
  }

  private async recordOrderAudit(
    tx: Prisma.TransactionClient,
    context: TenantContext,
    entityId: string,
    action: string,
    metadata: Prisma.InputJsonValue,
  ) {
    await tx.auditEvent.create({
      data: {
        tenantId: context.tenantId,
        userId: context.userId,
        action,
        entityType: 'PurchaseOrder',
        entityId,
        metadata,
      },
    });
  }

  private async recordSupplierBillAudit(
    tx: Prisma.TransactionClient,
    context: TenantContext,
    entityId: string,
    action: string,
    metadata: Prisma.InputJsonValue,
  ) {
    await tx.auditEvent.create({
      data: {
        tenantId: context.tenantId,
        userId: context.userId,
        action,
        entityType: 'SupplierBill',
        entityId,
        metadata,
      },
    });
  }

  private async toBaseQuantity(
    context: TenantContext,
    productId: string,
    baseUnitId: string,
    unitId: string,
    quantity: Prisma.Decimal,
    tx: Prisma.TransactionClient,
  ) {
    if (unitId === baseUnitId) {
      return quantity;
    }

    const conversion = await tx.productUnitConversion.findFirst({
      where: {
        tenantId: context.tenantId,
        productId,
        fromUnitId: unitId,
        toUnitId: baseUnitId,
      },
    });

    if (!conversion) {
      throw new BadRequestException('No product unit conversion exists to the base unit.');
    }

    return convertStoredQuantity(quantity, conversion.factor);
  }

  private async assertSupplier(
    context: TenantContext,
    supplierId: string,
    tx: Prisma.TransactionClient,
  ) {
    const supplier = await tx.partner.findFirst({
      where: {
        id: supplierId,
        tenantId: context.tenantId,
        isActive: true,
        partnerType: { in: [PartnerType.SUPPLIER, PartnerType.BOTH] },
      },
    });

    if (!supplier) {
      throw new NotFoundException('Supplier not found for this tenant.');
    }
  }

  private async assertBranch(
    context: TenantContext,
    branchId: string,
    tx: Prisma.TransactionClient,
  ) {
    const branch = await tx.branch.findFirst({
      where: {
        AND: branchWhere(context),
        id: branchId,
        tenantId: context.tenantId,
        isActive: true,
      },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found for this tenant.');
    }
  }

  private async assertWarehouse(
    context: TenantContext,
    warehouseId: string,
    tx: Prisma.TransactionClient,
    branchId?: string,
  ) {
    const warehouse = await tx.warehouse.findFirst({
      where: {
        AND: warehouseWhere(context),
        id: warehouseId,
        tenantId: context.tenantId,
        isActive: true,
      },
    });

    if (!warehouse) {
      throw new NotFoundException('Warehouse not found for this tenant.');
    }

    if (branchId && warehouse.branchId && warehouse.branchId !== branchId) {
      throw new BadRequestException('Warehouse does not belong to the selected branch.');
    }
  }

  private async tenantBaseCurrency(context: TenantContext, tx: Prisma.TransactionClient) {
    const tenant = await tx.tenant.findUnique({
      where: { id: context.tenantId },
      select: { baseCurrency: true },
    });

    return tenant?.baseCurrency ?? 'USD';
  }

  private async tenantTransactionCurrency(
    context: TenantContext,
    tx: Prisma.TransactionClient,
    requestedCurrencyCode?: string,
  ) {
    const baseCurrency = await this.tenantBaseCurrency(context, tx);

    return assertBaseCurrencyOnlyCurrency(requestedCurrencyCode ?? baseCurrency, baseCurrency);
  }

  private addDays(date: Date, days: number) {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
  }

  private assertDateOrder(startDate: Date, endDate?: Date) {
    if (endDate && endDate < startDate) {
      throw new BadRequestException('Expected date cannot be before order date.');
    }
  }

  private assertBillDateOrder(billDate: Date, dueDate: Date) {
    if (dueDate < billDate) {
      throw new BadRequestException('Due date cannot be before bill date.');
    }
  }

  private assertPostingDateOrder(billDate: Date, postedAt: Date) {
    if (postedAt < billDate) {
      throw new BadRequestException('Posting date cannot be before bill date.');
    }
  }
}
