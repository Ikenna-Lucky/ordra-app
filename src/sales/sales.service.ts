import { CancelOrderDto } from '../common/dto/cancel-order.dto';
import { ReversePaymentDto } from '../common/dto/reverse-payment.dto';
import { paginatedResponse, paginationFromQuery } from '../common/pagination';
import { SalesOrderView, SearchSalesOrdersQueryDto } from './dto/search-sales-orders-query.dto';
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
  creditNoteWhere,
  customerPaymentWhere,
  dispatchWhere,
  invoiceWhere,
  returnLineWhere,
  returnWhere,
  salesOrderLineWhere,
  salesOrderWhere,
  warehouseRecordWhere,
  warehouseWhere,
} from '../tenancy/location-access';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  assertInvoiceComplianceAllowsPosting,
  initialInvoiceExternalValidationStatus,
  taxCompliancePolicy,
} from '../common/tax-compliance-policy';
import {
  CreditNoteStatus,
  CustomerPaymentMethod,
  CustomerPaymentStatus,
  InvoiceStatus,
  BankReconciliationMatchedEntityType,
  PartnerType,
  Prisma,
  InvoicePaymentStatus,
  ReturnStatus,
  ReturnType,
  SalesOrderApprovalDecision,
  SalesOrderApprovalStatus,
  SalesOrderReservationStatus,
  SalesOrderStatus,
  StockBalance,
  StockMovementType,
  StockReservation,
  StockReservationStatus,
} from '@prisma/client';
import { startOfDay, startOfNextDay } from '../common/accounting-date';
import { assertBaseCurrencyOnlyCurrency } from '../common/currency-policy';
import { nextDocumentReference } from '../common/document-sequences';
import { documentLocalizationSnapshot } from '../common/document-localization';
import { PrismaService } from '../database/prisma.service';
import { postingTransaction } from '../idempotency/posting-transaction';
import { FinanceService } from '../finance/finance.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateCustomerReturnDto } from './dto/create-customer-return.dto';
import { CreateSalesOrderDto, CreateSalesOrderLineDto } from './dto/create-sales-order.dto';
import { DecideSalesOrderDto } from './dto/decide-sales-order.dto';
import { DispatchSalesOrderDto } from './dto/dispatch-sales-order.dto';
import { GenerateCreditNoteDto } from './dto/generate-credit-note.dto';
import { GenerateInvoiceDto } from './dto/generate-invoice.dto';
import { ReceiveCustomerReturnDto } from './dto/receive-customer-return.dto';
import { RecordInvoicePaymentDto } from './dto/record-invoice-payment.dto';
import { SalesReportQueryDto } from './dto/sales-report-query.dto';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto';

// A fully credited invoice was posted first, so it still counts as a sale.
const postedInvoices = [InvoiceStatus.POSTED, InvoiceStatus.CREDITED];

// What each tab on the sales orders page shows.
const salesOrderViewWhere: Record<SalesOrderView, Prisma.SalesOrderWhereInput> = {
  all: {},
  approve: { status: SalesOrderStatus.AWAITING_APPROVAL },
  reserve: {
    status: SalesOrderStatus.APPROVED,
    reservationStatus: {
      in: [
        SalesOrderReservationStatus.NOT_RESERVED,
        SalesOrderReservationStatus.SHORTAGE,
        SalesOrderReservationStatus.PARTIALLY_RESERVED,
      ],
    },
  },
  dispatch: {
    status: { in: [SalesOrderStatus.APPROVED, SalesOrderStatus.PARTIALLY_FULFILLED] },
    reservationStatus: SalesOrderReservationStatus.RESERVED,
  },
  invoice: {
    dispatches: {
      some: { OR: [{ invoices: { none: {} } }, { invoices: { some: { status: 'DRAFT' } } }] },
    },
  },
  payment: {
    invoices: { some: { status: { in: postedInvoices }, outstandingMinor: { gt: 0 } } },
  },
};

type SalesOrderLineInput = CreateSalesOrderLineDto;
type ReservationShortage = {
  salesOrderLineId: string;
  productId: string;
  requiredQty: string;
  availableQty: string;
};
type ReservationContext = {
  balance: StockBalance;
  requiredQty: Prisma.Decimal;
  availableQty: Prisma.Decimal;
};
type SalesReportDateRange = {
  createdAt?: Prisma.DateTimeFilter;
  postedAt?: Prisma.DateTimeFilter;
  invoiceDate?: Prisma.DateTimeFilter;
  paymentDate?: Prisma.DateTimeFilter;
  creditNoteDate?: Prisma.DateTimeFilter;
};

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
  ) {}

  listOrders(context: TenantContext) {
    return this.prisma.salesOrder.findMany({
      where: { AND: salesOrderWhere(context), tenantId: context.tenantId },
      include: {
        customer: true,
        branch: true,
        warehouse: true,
        lines: { include: { product: true, unit: true, taxCode: true } },
        dispatches: {
          include: { lines: { include: { product: true } } },
          orderBy: { postedAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async searchOrders(context: TenantContext, query: SearchSalesOrdersQueryDto) {
    const pagination = paginationFromQuery(query);
    const contains = { contains: query.search, mode: Prisma.QueryMode.insensitive };
    const where: Prisma.SalesOrderWhereInput = {
      tenantId: context.tenantId,
      AND: [salesOrderWhere(context), salesOrderViewWhere[query.view ?? 'all']],
      ...(query.search
        ? {
            OR: [
              { reference: contains },
              { customer: { OR: [{ name: contains }, { code: contains }] } },
            ],
          }
        : {}),
    };
    const countView = (view: SalesOrderView) =>
      this.prisma.salesOrder.count({
        where: {
          tenantId: context.tenantId,
          AND: [salesOrderWhere(context), salesOrderViewWhere[view]],
        },
      });

    const [items, total, all, approve, reserve, dispatch, invoice, payment] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where,
        select: {
          id: true,
          reference: true,
          status: true,
          approvalStatus: true,
          reservationStatus: true,
          currencyCode: true,
          grandTotalMinor: true,
          createdAt: true,
          customer: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
        },
        // The id keeps the order steady when two records share a time.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.salesOrder.count({ where }),
      countView('all'),
      countView('approve'),
      countView('reserve'),
      countView('dispatch'),
      countView('invoice'),
      countView('payment'),
    ]);

    return {
      ...paginatedResponse(items, pagination, total),
      counts: { all, approve, reserve, dispatch, invoice, payment },
    };
  }

  async getOrder(context: TenantContext, orderId: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { AND: salesOrderWhere(context), id: orderId, tenantId: context.tenantId },
      include: {
        customer: true,
        branch: true,
        warehouse: true,
        createdByUser: { select: { id: true, email: true, displayName: true } },
        lines: { include: { product: true, unit: true, taxCode: true } },
        approvalEvents: {
          include: { decidedByUser: { select: { id: true, email: true, displayName: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('Sales order not found for this tenant.');
    }

    return order;
  }

  async getSalesControlSummary(context: TenantContext, query: SalesReportQueryDto) {
    const range = this.buildDateRange(query);

    const [
      orderCount,
      pendingApprovalCount,
      approvedAwaitingReservationCount,
      dispatchCount,
      invoiceTotals,
      paymentTotals,
      creditNoteTotals,
      openInvoiceCount,
      overdueInvoiceCount,
      returnCount,
    ] = await Promise.all([
      this.prisma.salesOrder.count({
        where: {
          AND: salesOrderWhere(context),
          tenantId: context.tenantId,
          createdAt: range.createdAt,
        },
      }),
      this.prisma.salesOrder.count({
        where: {
          AND: salesOrderWhere(context),
          tenantId: context.tenantId,
          status: SalesOrderStatus.AWAITING_APPROVAL,
          createdAt: range.createdAt,
        },
      }),
      this.prisma.salesOrder.count({
        where: {
          AND: salesOrderWhere(context),
          tenantId: context.tenantId,
          status: SalesOrderStatus.APPROVED,
          reservationStatus: SalesOrderReservationStatus.NOT_RESERVED,
          createdAt: range.createdAt,
        },
      }),
      this.prisma.dispatch.count({
        where: {
          AND: dispatchWhere(context),
          tenantId: context.tenantId,
          postedAt: range.postedAt,
        },
      }),
      this.prisma.invoice.aggregate({
        where: {
          AND: invoiceWhere(context),
          tenantId: context.tenantId,
          invoiceDate: range.invoiceDate,
          status: { in: postedInvoices },
        },
        _sum: { grandTotalMinor: true, outstandingMinor: true },
      }),
      this.prisma.customerPayment.aggregate({
        where: {
          AND: customerPaymentWhere(context),
          tenantId: context.tenantId,
          paymentDate: range.paymentDate,
          status: CustomerPaymentStatus.RECORDED,
        },
        _sum: { amountMinor: true },
      }),
      this.prisma.creditNote.aggregate({
        where: {
          AND: creditNoteWhere(context),
          tenantId: context.tenantId,
          creditNoteDate: range.creditNoteDate,
          status: CreditNoteStatus.POSTED,
        },
        _sum: { grandTotalMinor: true },
      }),
      this.prisma.invoice.count({
        where: {
          AND: invoiceWhere(context),
          tenantId: context.tenantId,
          outstandingMinor: { gt: 0 },
          status: { in: postedInvoices },
        },
      }),
      this.prisma.invoice.count({
        where: {
          AND: invoiceWhere(context),
          tenantId: context.tenantId,
          outstandingMinor: { gt: 0 },
          dueDate: { lt: startOfDay(query.asOfDate ? new Date(query.asOfDate) : new Date()) },
          status: { in: postedInvoices },
        },
      }),
      this.prisma.return.count({
        where: {
          AND: returnWhere(context),
          tenantId: context.tenantId,
          createdAt: range.createdAt,
        },
      }),
    ]);

    const invoicedMinor = invoiceTotals._sum.grandTotalMinor ?? 0;
    const creditedMinor = creditNoteTotals._sum.grandTotalMinor ?? 0;

    return {
      period: this.reportPeriod(query),
      orderCount,
      pendingApprovalCount,
      approvedAwaitingReservationCount,
      dispatchCount,
      returnCount,
      invoicedMinor,
      creditedMinor,
      netSalesMinor: invoicedMinor - creditedMinor,
      paymentReceivedMinor: paymentTotals._sum.amountMinor ?? 0,
      invoiceOutstandingMinor: invoiceTotals._sum.outstandingMinor ?? 0,
      openInvoiceCount,
      overdueInvoiceCount,
    };
  }

  /** Invoiced and collected amounts for this month and the five before it. */
  async getMonthlySales(context: TenantContext, query: SalesReportQueryDto) {
    const today = query.asOfDate ? new Date(query.asOfDate) : new Date();
    const firstDay = (offset: number) =>
      new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));

    const months = await Promise.all(
      [-5, -4, -3, -2, -1, 0].map(async (offset) => {
        const range = { gte: firstDay(offset), lt: firstDay(offset + 1) };
        const [invoices, payments] = await Promise.all([
          this.prisma.invoice.aggregate({
            where: {
              AND: invoiceWhere(context),
              tenantId: context.tenantId,
              invoiceDate: range,
              status: { in: postedInvoices },
            },
            _sum: { grandTotalMinor: true },
          }),
          this.prisma.customerPayment.aggregate({
            where: {
              AND: customerPaymentWhere(context),
              tenantId: context.tenantId,
              paymentDate: range,
              status: CustomerPaymentStatus.RECORDED,
            },
            _sum: { amountMinor: true },
          }),
        ]);

        return {
          month: range.gte.toISOString().slice(0, 7),
          invoicedMinor: invoices._sum.grandTotalMinor ?? 0,
          collectedMinor: payments._sum.amountMinor ?? 0,
        };
      }),
    );

    return { months };
  }

  async getReceivablesAging(context: TenantContext, query: SalesReportQueryDto) {
    const asOfDate = query.asOfDate ? new Date(query.asOfDate) : new Date();
    const invoices = await this.prisma.invoice.findMany({
      where: {
        AND: invoiceWhere(context),
        tenantId: context.tenantId,
        outstandingMinor: { gt: 0 },
        status: { in: postedInvoices },
      },
      include: { customer: true },
      orderBy: [{ dueDate: 'asc' }, { invoiceDate: 'asc' }],
    });

    const buckets = {
      currentMinor: 0,
      days1To30Minor: 0,
      days31To60Minor: 0,
      days61To90Minor: 0,
      over90Minor: 0,
    };

    const invoicesWithAge = invoices.map((invoice) => {
      const daysOverdue = Math.max(0, this.daysBetween(invoice.dueDate, asOfDate));
      this.addToAgingBucket(buckets, daysOverdue, invoice.outstandingMinor);

      return {
        invoiceId: invoice.id,
        reference: invoice.reference,
        customerId: invoice.customerId,
        customerName: invoice.customer.name,
        invoiceDate: invoice.invoiceDate,
        dueDate: invoice.dueDate,
        currencyCode: invoice.currencyCode,
        outstandingMinor: invoice.outstandingMinor,
        daysOverdue,
        paymentStatus: invoice.paymentStatus,
      };
    });

    return {
      asOfDate,
      ...buckets,
      totalOutstandingMinor: invoicesWithAge.reduce(
        (total, invoice) => total + invoice.outstandingMinor,
        0,
      ),
      invoices: invoicesWithAge,
    };
  }

  async getFulfilmentExceptions(context: TenantContext, query: SalesReportQueryDto) {
    const range = this.buildDateRange(query);
    const [approvalQueue, reservationQueue, shippedNotInvoiced, returnsAwaitingCredit] =
      await Promise.all([
        this.prisma.salesOrder.findMany({
          where: {
            AND: salesOrderWhere(context),
            tenantId: context.tenantId,
            status: SalesOrderStatus.AWAITING_APPROVAL,
            createdAt: range.createdAt,
          },
          include: { customer: true, warehouse: true },
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.salesOrder.findMany({
          where: {
            AND: salesOrderWhere(context),
            tenantId: context.tenantId,
            status: SalesOrderStatus.APPROVED,
            reservationStatus: {
              in: [
                SalesOrderReservationStatus.NOT_RESERVED,
                SalesOrderReservationStatus.SHORTAGE,
                SalesOrderReservationStatus.PARTIALLY_RESERVED,
              ],
            },
            createdAt: range.createdAt,
          },
          include: { customer: true, warehouse: true },
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.dispatch.findMany({
          where: {
            AND: dispatchWhere(context),
            tenantId: context.tenantId,
            postedAt: range.postedAt,
            invoices: { none: {} },
          },
          include: { salesOrder: { include: { customer: true } }, warehouse: true },
          orderBy: { postedAt: 'asc' },
        }),
        this.prisma.return.findMany({
          where: {
            AND: returnWhere(context),
            tenantId: context.tenantId,
            status: ReturnStatus.INSPECTED,
            createdAt: range.createdAt,
            creditNote: null,
          },
          include: { partner: true },
          orderBy: { createdAt: 'asc' },
        }),
      ]);

    return {
      period: this.reportPeriod(query),
      approvalQueue: approvalQueue.map((order) => ({
        orderId: order.id,
        reference: order.reference,
        customerName: order.customer.name,
        warehouseName: order.warehouse.name,
        grandTotalMinor: order.grandTotalMinor,
        createdAt: order.createdAt,
      })),
      reservationQueue: reservationQueue.map((order) => ({
        orderId: order.id,
        reference: order.reference,
        customerName: order.customer.name,
        warehouseName: order.warehouse.name,
        reservationStatus: order.reservationStatus,
        grandTotalMinor: order.grandTotalMinor,
        createdAt: order.createdAt,
      })),
      shippedNotInvoiced: shippedNotInvoiced.map((dispatch) => ({
        dispatchId: dispatch.id,
        reference: dispatch.reference,
        orderReference: dispatch.salesOrder.reference,
        customerName: dispatch.salesOrder.customer.name,
        warehouseName: dispatch.warehouse.name,
        postedAt: dispatch.postedAt,
      })),
      returnsAwaitingCredit: returnsAwaitingCredit.map((returnRecord) => ({
        returnId: returnRecord.id,
        reference: returnRecord.reference,
        customerName: returnRecord.partner.name,
        createdAt: returnRecord.createdAt,
      })),
    };
  }

  listInvoices(context: TenantContext) {
    return this.prisma.invoice.findMany({
      where: { AND: invoiceWhere(context), tenantId: context.tenantId },
      include: {
        customer: true,
        salesOrder: true,
        dispatch: true,
        paymentAllocations: { include: { customerPayment: true } },
        lines: { include: { product: true, taxCode: true } },
      },
      orderBy: { invoiceDate: 'desc' },
    });
  }

  async getInvoice(context: TenantContext, invoiceId: string) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { AND: invoiceWhere(context), id: invoiceId, tenantId: context.tenantId },
      include: {
        customer: true,
        salesOrder: true,
        dispatch: true,
        lines: {
          include: {
            product: true,
            taxCode: true,
            salesOrderLine: true,
            dispatchLine: true,
          },
        },
        paymentAllocations: { include: { customerPayment: true } },
      },
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found for this tenant.');
    }

    return {
      ...invoice,
      documentLocalization: await this.tenantDocumentLocalization(context),
    };
  }

  async postInvoice(context: TenantContext, invoiceId: string) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const invoice = await tx.invoice.findFirst({
          where: { AND: invoiceWhere(context), id: invoiceId, tenantId: context.tenantId },
          include: { lines: true },
        });

        if (!invoice) {
          throw new NotFoundException('Invoice not found for this tenant.');
        }

        if (invoice.status === InvoiceStatus.POSTED) {
          const postedInvoice = await tx.invoice.findFirstOrThrow({
            where: { AND: invoiceWhere(context), id: invoice.id, tenantId: context.tenantId },
            include: {
              customer: true,
              salesOrder: true,
              dispatch: true,
              lines: { include: { product: true, taxCode: true } },
              paymentAllocations: { include: { customerPayment: true } },
            },
          });
          const journal = await tx.journal.findFirst({
            where: {
              tenantId: context.tenantId,
              sourceType: 'INVOICE',
              sourceId: invoice.id,
            },
            include: {
              period: true,
              lines: { include: { account: true, partner: true, product: true } },
            },
          });

          return { invoice: postedInvoice, journal };
        }

        if (invoice.status !== InvoiceStatus.DRAFT) {
          throw new BadRequestException('Only draft invoices can be posted.');
        }

        if (invoice.lines.length === 0) {
          throw new BadRequestException('Invoice must have at least one line before posting.');
        }

        if (invoice.grandTotalMinor <= 0 || invoice.outstandingMinor !== invoice.grandTotalMinor) {
          throw new BadRequestException('Invoice totals are not ready for posting.');
        }

        assertInvoiceComplianceAllowsPosting(
          await this.tenantTaxCompliancePolicy(context, tx),
          invoice.externalValidationStatus,
        );

        // Invoice status and its receivable journal must commit together to avoid orphan finance state.
        const journal = await this.finance.createPostedInvoiceJournal(context, invoice, tx);

        const postedInvoice = await tx.invoice.update({
          where: { AND: invoiceWhere(context), id: invoice.id },
          data: {
            status: InvoiceStatus.POSTED,
            postedAt: new Date(),
          },
          include: {
            customer: true,
            salesOrder: true,
            dispatch: true,
            lines: { include: { product: true, taxCode: true } },
            paymentAllocations: { include: { customerPayment: true } },
          },
        });

        await this.recordInvoiceAudit(tx, context, invoice.id, 'INVOICE_POSTED', {
          invoiceReference: invoice.reference,
          journalId: journal.id,
          journalReference: journal.reference,
          grandTotalMinor: invoice.grandTotalMinor,
        });

        return { invoice: postedInvoice, journal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  listCustomerPayments(context: TenantContext) {
    return this.prisma.customerPayment.findMany({
      where: { AND: customerPaymentWhere(context), tenantId: context.tenantId },
      include: this.customerPaymentInclude(),
      orderBy: { paymentDate: 'desc' },
    });
  }

  async getCustomerPayment(context: TenantContext, paymentId: string) {
    const payment = await this.prisma.customerPayment.findFirst({
      where: { AND: customerPaymentWhere(context), id: paymentId, tenantId: context.tenantId },
      include: this.customerPaymentInclude(),
    });

    if (!payment) {
      throw new NotFoundException('Customer payment not found for this tenant.');
    }

    return payment;
  }

  listCreditNotes(context: TenantContext) {
    return this.prisma.creditNote.findMany({
      where: { AND: creditNoteWhere(context), tenantId: context.tenantId },
      include: this.creditNoteInclude(),
      orderBy: { creditNoteDate: 'desc' },
    });
  }

  async getCreditNote(context: TenantContext, creditNoteId: string) {
    const creditNote = await this.prisma.creditNote.findFirst({
      where: { AND: creditNoteWhere(context), id: creditNoteId, tenantId: context.tenantId },
      include: this.creditNoteInclude(),
    });

    if (!creditNote) {
      throw new NotFoundException('Credit note not found for this tenant.');
    }

    return creditNote;
  }

  async postCreditNote(context: TenantContext, creditNoteId: string) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const creditNote = await tx.creditNote.findFirst({
          where: { AND: creditNoteWhere(context), id: creditNoteId, tenantId: context.tenantId },
          include: { invoice: true, lines: true },
        });

        if (!creditNote) {
          throw new NotFoundException('Credit note not found for this tenant.');
        }

        if (creditNote.status === CreditNoteStatus.POSTED) {
          const postedCreditNote = await tx.creditNote.findFirstOrThrow({
            where: { AND: creditNoteWhere(context), id: creditNote.id, tenantId: context.tenantId },
            include: this.creditNoteInclude(),
          });
          const journal = await tx.journal.findFirst({
            where: {
              tenantId: context.tenantId,
              sourceType: 'CREDIT_NOTE',
              sourceId: creditNote.id,
            },
            include: {
              period: true,
              lines: { include: { account: true, partner: true, product: true } },
            },
          });

          return { creditNote: postedCreditNote, journal };
        }

        if (creditNote.status !== CreditNoteStatus.DRAFT) {
          throw new BadRequestException('Only draft credit notes can be posted.');
        }

        if (creditNote.invoice.status !== InvoiceStatus.POSTED) {
          throw new BadRequestException('Only posted invoices can receive posted credit notes.');
        }

        if (creditNote.lines.length === 0) {
          throw new BadRequestException('Credit note must have at least one line before posting.');
        }

        if (creditNote.grandTotalMinor <= 0) {
          throw new BadRequestException('Credit note total must be greater than zero.');
        }

        if (creditNote.grandTotalMinor > creditNote.invoice.outstandingMinor) {
          throw new BadRequestException(
            'Credit note exceeds invoice outstanding balance. Customer refund workflow is not yet enabled.',
          );
        }

        // Credit posting, AR reduction and invoice settlement state must commit together.
        const journal = await this.finance.createPostedCreditNoteJournal(context, creditNote, tx);
        const nextOutstandingMinor =
          creditNote.invoice.outstandingMinor - creditNote.grandTotalMinor;
        const postedCreditTotals = await tx.creditNote.aggregate({
          where: {
            AND: creditNoteWhere(context),
            tenantId: context.tenantId,
            invoiceId: creditNote.invoiceId,
            status: CreditNoteStatus.POSTED,
          },
          _sum: { grandTotalMinor: true },
        });
        const totalPostedCreditMinor =
          (postedCreditTotals._sum.grandTotalMinor ?? 0) + creditNote.grandTotalMinor;
        const nextInvoiceStatus =
          totalPostedCreditMinor >= creditNote.invoice.grandTotalMinor
            ? InvoiceStatus.CREDITED
            : InvoiceStatus.POSTED;
        const nextPaymentStatus =
          nextOutstandingMinor === 0
            ? InvoicePaymentStatus.PAID
            : nextOutstandingMinor === creditNote.invoice.grandTotalMinor
              ? InvoicePaymentStatus.UNPAID
              : InvoicePaymentStatus.PARTIALLY_PAID;

        const updateResult = await tx.invoice.updateMany({
          where: {
            AND: invoiceWhere(context),
            id: creditNote.invoiceId,
            tenantId: context.tenantId,
            outstandingMinor: creditNote.invoice.outstandingMinor,
            status: InvoiceStatus.POSTED,
          },
          data: {
            status: nextInvoiceStatus,
            outstandingMinor: nextOutstandingMinor,
            paymentStatus: nextPaymentStatus,
          },
        });

        if (updateResult.count !== 1) {
          throw new BadRequestException(
            'Invoice balance changed while posting credit note. Please retry.',
          );
        }

        const postedCreditNote = await tx.creditNote.update({
          where: { AND: creditNoteWhere(context), id: creditNote.id },
          data: {
            status: CreditNoteStatus.POSTED,
            postedAt: new Date(),
          },
          include: this.creditNoteInclude(),
        });

        await this.recordCreditNoteAudit(tx, context, creditNote.id, 'CREDIT_NOTE_POSTED', {
          creditNoteReference: creditNote.reference,
          invoiceId: creditNote.invoiceId,
          invoiceReference: creditNote.invoice.reference,
          journalId: journal.id,
          journalReference: journal.reference,
          grandTotalMinor: creditNote.grandTotalMinor,
          outstandingMinor: nextOutstandingMinor,
        });

        return { creditNote: postedCreditNote, journal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  listReturns(context: TenantContext) {
    return this.prisma.return.findMany({
      where: { AND: returnWhere(context), tenantId: context.tenantId },
      include: this.returnInclude(),
      orderBy: { createdAt: 'desc' },
    });
  }

  async getReturn(context: TenantContext, returnId: string) {
    const returnRecord = await this.prisma.return.findFirst({
      where: { AND: returnWhere(context), id: returnId, tenantId: context.tenantId },
      include: this.returnInclude(),
    });

    if (!returnRecord) {
      throw new NotFoundException('Return request not found for this tenant.');
    }

    return returnRecord;
  }

  async createCustomerReturn(context: TenantContext, dto: CreateCustomerReturnDto) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const dispatch = await tx.dispatch.findFirst({
          where: { AND: dispatchWhere(context), id: dto.dispatchId, tenantId: context.tenantId },
          include: {
            salesOrder: true,
            lines: {
              include: {
                product: true,
                salesOrderLine: true,
              },
            },
          },
        });

        if (!dispatch) {
          throw new NotFoundException('Dispatch not found for this tenant.');
        }

        if (dispatch.status !== 'POSTED') {
          throw new BadRequestException('Only posted dispatches can receive customer returns.');
        }

        const reference = dto.reference.toUpperCase();
        const existingReturn = await tx.return.findUnique({
          where: {
            AND: returnWhere(context),
            tenantId_reference: {
              tenantId: context.tenantId,
              reference,
            },
          },
        });

        if (existingReturn) {
          throw new BadRequestException('Return reference already exists for this tenant.');
        }

        const dispatchLinesById = new Map(dispatch.lines.map((line) => [line.id, line]));
        const seenLineIds = new Set<string>();
        const lineDrafts = [];

        for (const line of dto.lines) {
          if (seenLineIds.has(line.dispatchLineId)) {
            throw new BadRequestException('Return request cannot repeat the same dispatch line.');
          }
          seenLineIds.add(line.dispatchLineId);

          const dispatchLine = dispatchLinesById.get(line.dispatchLineId);
          if (!dispatchLine) {
            throw new BadRequestException('Return line must belong to the selected dispatch.');
          }

          const requestedQty = new Prisma.Decimal(line.requestedQty);
          if (requestedQty.lte(0)) {
            throw new BadRequestException('Return quantity must be greater than zero.');
          }

          const previousRequested = await tx.returnLine.aggregate({
            where: {
              AND: returnLineWhere(context),
              tenantId: context.tenantId,
              sourceLineType: 'dispatch_line',
              sourceLineId: dispatchLine.id,
              returnRecord: { status: { not: ReturnStatus.CANCELLED } },
            },
            _sum: { requestedQty: true },
          });

          const alreadyRequested = previousRequested._sum.requestedQty ?? new Prisma.Decimal(0);
          const eligibleQty = dispatchLine.quantity.minus(alreadyRequested);

          if (requestedQty.gt(eligibleQty)) {
            throw new BadRequestException(
              `Return quantity exceeds remaining dispatched quantity for ${dispatchLine.product.sku}.`,
            );
          }

          lineDrafts.push({
            tenantId: context.tenantId,
            productId: dispatchLine.productId,
            sourceLineType: 'dispatch_line',
            sourceLineId: dispatchLine.id,
            requestedQty,
          });
        }

        const returnRecord = await tx.return.create({
          data: {
            tenantId: context.tenantId,
            reference,
            returnType: ReturnType.CUSTOMER_RETURN,
            partnerId: dispatch.salesOrder.customerId,
            sourceType: 'dispatch',
            sourceId: dispatch.id,
            warehouseId: dispatch.warehouseId,
            reason: dto.reason,
            lines: { create: lineDrafts },
          },
          include: this.returnInclude(),
        });

        await this.recordReturnAudit(tx, context, returnRecord.id, 'CUSTOMER_RETURN_REQUESTED', {
          reference: returnRecord.reference,
          dispatchId: dispatch.id,
          dispatchReference: dispatch.reference,
          salesOrderId: dispatch.salesOrderId,
          lineCount: lineDrafts.length,
        });

        return returnRecord;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async receiveCustomerReturn(
    context: TenantContext,
    returnId: string,
    dto: ReceiveCustomerReturnDto,
  ) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const returnRecord = await tx.return.findFirst({
          where: { AND: returnWhere(context), id: returnId, tenantId: context.tenantId },
          include: { lines: { include: { product: true } } },
        });

        if (!returnRecord) {
          throw new NotFoundException('Return request not found for this tenant.');
        }

        if (returnRecord.returnType !== ReturnType.CUSTOMER_RETURN) {
          throw new BadRequestException('Only customer returns can be received here.');
        }

        if (returnRecord.sourceType !== 'dispatch') {
          throw new BadRequestException('Customer return must be linked to a dispatch.');
        }

        if (
          returnRecord.status !== ReturnStatus.REQUESTED &&
          returnRecord.status !== ReturnStatus.APPROVED &&
          returnRecord.status !== ReturnStatus.RECEIVED
        ) {
          throw new BadRequestException('Return request is not open for receiving.');
        }

        const dispatch = await tx.dispatch.findFirst({
          where: {
            AND: dispatchWhere(context),
            id: returnRecord.sourceId,
            tenantId: context.tenantId,
          },
        });

        if (!dispatch) {
          throw new NotFoundException('Linked dispatch not found for this tenant.');
        }

        const linesById = new Map(returnRecord.lines.map((line) => [line.id, line]));
        const seenLineIds = new Set<string>();

        for (const line of dto.lines) {
          if (seenLineIds.has(line.returnLineId)) {
            throw new BadRequestException('Receive request cannot repeat the same return line.');
          }
          seenLineIds.add(line.returnLineId);

          const returnLine = linesById.get(line.returnLineId);
          if (!returnLine) {
            throw new BadRequestException('Receive line must belong to the selected return.');
          }

          const receivedQty = new Prisma.Decimal(line.receivedQty);
          const restockQty = new Prisma.Decimal(line.restockQty);
          const writeOffQty = new Prisma.Decimal(line.writeOffQty);
          const classifiedQty = restockQty.plus(writeOffQty);

          if (receivedQty.lte(0)) {
            throw new BadRequestException('Received quantity must be greater than zero.');
          }

          if (restockQty.lt(0) || writeOffQty.lt(0) || !classifiedQty.eq(receivedQty)) {
            throw new BadRequestException(
              'Restock and write-off quantities must add up to the received quantity.',
            );
          }

          const remainingQty = returnLine.requestedQty.minus(returnLine.receivedQty);
          if (receivedQty.gt(remainingQty)) {
            throw new BadRequestException(
              `Received quantity exceeds remaining return quantity for ${returnLine.product.sku}.`,
            );
          }

          const balance = await tx.stockBalance.findUnique({
            where: {
              AND: warehouseRecordWhere(context),
              tenantId_productId_warehouseId: {
                tenantId: context.tenantId,
                productId: returnLine.productId,
                warehouseId: dispatch.warehouseId,
              },
            },
          });

          if (!balance) {
            throw new BadRequestException('No stock balance exists for the return warehouse.');
          }

          const balanceUpdate = await tx.stockBalance.updateMany({
            where: { AND: warehouseRecordWhere(context), id: balance.id, version: balance.version },
            data: {
              onHandQty: balance.onHandQty.plus(receivedQty),
              quarantinedQty: balance.quarantinedQty.plus(writeOffQty),
              version: { increment: 1 },
            },
          });

          if (balanceUpdate.count !== 1) {
            throw new BadRequestException(
              'Stock balance changed while receiving return. Please retry.',
            );
          }

          await tx.returnLine.update({
            where: { AND: returnLineWhere(context), id: returnLine.id },
            data: {
              receivedQty: returnLine.receivedQty.plus(receivedQty),
              restockedQty: returnLine.restockedQty.plus(restockQty),
              writtenOffQty: returnLine.writtenOffQty.plus(writeOffQty),
            },
          });

          await tx.stockMovement.create({
            data: {
              tenantId: context.tenantId,
              productId: returnLine.productId,
              warehouseId: dispatch.warehouseId,
              movementType: StockMovementType.RETURN_IN,
              quantityDelta: receivedQty,
              sourceType: 'customer_return',
              sourceId: returnRecord.id,
              reason: dto.note ?? `Customer return ${returnRecord.reference} received.`,
              postedByUserId: context.userId,
            },
          });

          if (writeOffQty.gt(0)) {
            await tx.stockMovement.create({
              data: {
                tenantId: context.tenantId,
                productId: returnLine.productId,
                warehouseId: dispatch.warehouseId,
                movementType: StockMovementType.QUARANTINE_IN,
                quantityDelta: writeOffQty,
                sourceType: 'customer_return',
                sourceId: returnRecord.id,
                reason:
                  dto.note ?? `Customer return ${returnRecord.reference} received into quarantine.`,
                postedByUserId: context.userId,
              },
            });
          }
        }

        const refreshedLines = await tx.returnLine.findMany({
          where: {
            AND: returnLineWhere(context),
            tenantId: context.tenantId,
            returnId: returnRecord.id,
          },
        });
        const allLinesReceived = refreshedLines.every((line) =>
          line.receivedQty.gte(line.requestedQty),
        );

        const updatedReturn = await tx.return.update({
          where: { AND: returnWhere(context), id: returnRecord.id },
          data: {
            status: allLinesReceived ? ReturnStatus.INSPECTED : ReturnStatus.RECEIVED,
          },
          include: this.returnInclude(),
        });

        await this.recordReturnAudit(tx, context, returnRecord.id, 'CUSTOMER_RETURN_RECEIVED', {
          reference: returnRecord.reference,
          dispatchId: dispatch.id,
          warehouseId: dispatch.warehouseId,
          lineCount: dto.lines.length,
          fullyReceived: allLinesReceived,
        });

        return updatedReturn;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async generateCreditNoteFromReturn(
    context: TenantContext,
    returnId: string,
    dto: GenerateCreditNoteDto,
  ) {
    const creditNoteDate = dto.creditNoteDate ? new Date(dto.creditNoteDate) : new Date();

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const returnRecord = await tx.return.findFirst({
          where: { AND: returnWhere(context), id: returnId, tenantId: context.tenantId },
          include: { lines: { include: { product: true } } },
        });

        if (!returnRecord) {
          throw new NotFoundException('Return request not found for this tenant.');
        }

        if (returnRecord.returnType !== ReturnType.CUSTOMER_RETURN) {
          throw new BadRequestException(
            'Only customer returns can generate customer credit notes.',
          );
        }

        if (returnRecord.status !== ReturnStatus.INSPECTED) {
          throw new BadRequestException('Only fully inspected customer returns can be credited.');
        }

        if (returnRecord.sourceType !== 'dispatch') {
          throw new BadRequestException('Customer return must be linked to a dispatch.');
        }

        const invoice = await tx.invoice.findFirst({
          where: {
            AND: invoiceWhere(context),
            id: dto.invoiceId,
            tenantId: context.tenantId,
            dispatchId: returnRecord.sourceId,
          },
          include: { lines: true },
        });

        if (!invoice) {
          throw new NotFoundException('Invoice not found for this return dispatch.');
        }

        if (invoice.status === 'CANCELLED' || invoice.status === 'REVERSED') {
          throw new BadRequestException('Cancelled or reversed invoices cannot be credited.');
        }

        const existingCreditNote = await tx.creditNote.findUnique({
          where: {
            AND: creditNoteWhere(context),
            tenantId_returnId: {
              tenantId: context.tenantId,
              returnId: returnRecord.id,
            },
          },
        });

        if (existingCreditNote) {
          throw new BadRequestException('Return already has a credit note.');
        }

        const reference = dto.reference.toUpperCase();
        const duplicateReference = await tx.creditNote.findUnique({
          where: {
            AND: creditNoteWhere(context),
            tenantId_reference: {
              tenantId: context.tenantId,
              reference,
            },
          },
        });

        if (duplicateReference) {
          throw new BadRequestException('Credit note reference already exists for this tenant.');
        }

        await tx.$queryRaw`SELECT "id" FROM "Invoice"
          WHERE "tenantId" = ${context.tenantId} AND "id" = ${invoice.id} FOR UPDATE`;
        const invoiceLinesByDispatchLineId = new Map(
          invoice.lines.map((line) => [line.dispatchLineId, line]),
        );
        const creditLineDrafts = [];
        const allocations = new Map<
          string,
          { quantity: Prisma.Decimal; subtotalMinor: number; taxMinor: number }
        >();

        for (const returnLine of returnRecord.lines) {
          const creditQty = returnLine.receivedQty.minus(returnLine.creditedQty);

          if (creditQty.lte(0)) {
            continue;
          }

          const invoiceLine = invoiceLinesByDispatchLineId.get(returnLine.sourceLineId);
          if (!invoiceLine) {
            throw new BadRequestException('Return line does not match an invoice line.');
          }

          if (creditQty.gt(invoiceLine.quantity)) {
            throw new BadRequestException(
              `Credit quantity exceeds invoiced quantity for ${returnLine.product.sku}.`,
            );
          }

          let allocated = allocations.get(invoiceLine.id);
          if (!allocated) {
            const previous = await tx.creditNoteLine.aggregate({
              where: { tenantId: context.tenantId, invoiceLineId: invoiceLine.id },
              _sum: { quantity: true, lineSubtotalMinor: true, taxTotalMinor: true },
            });
            allocated = {
              quantity: previous._sum.quantity ?? new Prisma.Decimal(0),
              subtotalMinor: previous._sum.lineSubtotalMinor ?? 0,
              taxMinor: previous._sum.taxTotalMinor ?? 0,
            };
          }
          const lineSubtotalMinor = allocateMinorAmount(
            invoiceLine.lineSubtotalMinor,
            creditQty,
            invoiceLine.quantity,
            allocated.quantity,
            allocated.subtotalMinor,
          );
          const taxTotalMinor = allocateMinorAmount(
            invoiceLine.taxTotalMinor,
            creditQty,
            invoiceLine.quantity,
            allocated.quantity,
            allocated.taxMinor,
          );
          allocations.set(invoiceLine.id, {
            quantity: allocated.quantity.plus(creditQty),
            subtotalMinor: allocated.subtotalMinor + lineSubtotalMinor,
            taxMinor: allocated.taxMinor + taxTotalMinor,
          });
          const lineTotalMinor = lineSubtotalMinor + taxTotalMinor;

          creditLineDrafts.push({
            tenantId: context.tenantId,
            invoiceLineId: invoiceLine.id,
            returnLineId: returnLine.id,
            productId: returnLine.productId,
            descriptionSnapshot: invoiceLine.descriptionSnapshot,
            quantity: creditQty,
            unitPriceMinor: invoiceLine.unitPriceMinor,
            taxCodeId: invoiceLine.taxCodeId,
            lineSubtotalMinor,
            taxTotalMinor,
            lineTotalMinor,
          });

          await tx.returnLine.update({
            where: { AND: returnLineWhere(context), id: returnLine.id },
            data: { creditedQty: returnLine.creditedQty.plus(creditQty) },
          });
        }

        if (creditLineDrafts.length === 0) {
          throw new BadRequestException('Return has no uncredited received quantity.');
        }

        const totals = this.calculateInvoiceTotals(creditLineDrafts);

        if (totals.grandTotalMinor <= 0) {
          throw new BadRequestException('Credit note total must be greater than zero.');
        }

        const creditNote = await tx.creditNote.create({
          data: {
            tenantId: context.tenantId,
            reference,
            customerId: invoice.customerId,
            invoiceId: invoice.id,
            returnId: returnRecord.id,
            creditNoteDate,
            currencyCode: invoice.currencyCode,
            subtotalMinor: totals.subtotalMinor,
            taxTotalMinor: totals.taxTotalMinor,
            grandTotalMinor: totals.grandTotalMinor,
            reason: dto.reason ?? returnRecord.reason,
            lines: { create: creditLineDrafts },
          },
          include: this.creditNoteInclude(),
        });

        await tx.return.update({
          where: { AND: returnWhere(context), id: returnRecord.id },
          data: { status: ReturnStatus.CREDITED },
        });

        await this.recordCreditNoteAudit(
          tx,
          context,
          creditNote.id,
          'CREDIT_NOTE_GENERATED_FROM_RETURN',
          {
            creditNoteReference: creditNote.reference,
            invoiceId: invoice.id,
            invoiceReference: invoice.reference,
            returnId: returnRecord.id,
            returnReference: returnRecord.reference,
            grandTotalMinor: creditNote.grandTotalMinor,
          },
        );

        return creditNote;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async recordInvoicePayment(
    context: TenantContext,
    invoiceId: string,
    dto: RecordInvoicePaymentDto,
  ) {
    assertMoneyMinor(dto.amountMinor, 'Payment amount');
    const paymentDate = dto.paymentDate ? new Date(dto.paymentDate) : new Date();

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const invoice = await tx.invoice.findFirst({
          where: { AND: invoiceWhere(context), id: invoiceId, tenantId: context.tenantId },
        });

        if (!invoice) {
          throw new NotFoundException('Invoice not found for this tenant.');
        }

        if (invoice.status !== InvoiceStatus.POSTED) {
          throw new BadRequestException('Only posted invoices can receive payments.');
        }

        if (invoice.outstandingMinor <= 0) {
          throw new BadRequestException('Invoice has no outstanding balance.');
        }

        if (dto.amountMinor > invoice.outstandingMinor) {
          throw new BadRequestException('Payment amount exceeds invoice outstanding balance.');
        }

        const reference = dto.reference.toUpperCase();
        const duplicateReference = await tx.customerPayment.findUnique({
          where: {
            AND: customerPaymentWhere(context),
            tenantId_reference: {
              tenantId: context.tenantId,
              reference,
            },
          },
        });

        if (duplicateReference) {
          throw new BadRequestException(
            'Customer payment reference already exists for this tenant.',
          );
        }

        const nextOutstandingMinor = invoice.outstandingMinor - dto.amountMinor;
        const nextPaymentStatus =
          nextOutstandingMinor === 0
            ? InvoicePaymentStatus.PAID
            : InvoicePaymentStatus.PARTIALLY_PAID;

        const payment = await tx.customerPayment.create({
          data: {
            tenantId: context.tenantId,
            reference,
            customerId: invoice.customerId,
            bankAccountId: dto.bankAccountId,
            paymentDate,
            method: dto.method ?? CustomerPaymentMethod.BANK_TRANSFER,
            currencyCode: invoice.currencyCode,
            amountMinor: dto.amountMinor,
            unappliedMinor: 0,
            note: dto.note,
            allocations: {
              create: {
                tenantId: context.tenantId,
                invoiceId: invoice.id,
                amountMinor: dto.amountMinor,
              },
            },
          },
          include: this.customerPaymentInclude(),
        });

        // The receipt journal, allocation and invoice balance must move together for AR integrity.
        const journal = await this.finance.createPostedCustomerPaymentJournal(context, payment, tx);

        const updatedInvoice = await tx.invoice.update({
          where: { AND: invoiceWhere(context), id: invoice.id },
          data: {
            outstandingMinor: nextOutstandingMinor,
            paymentStatus: nextPaymentStatus,
          },
          include: {
            customer: true,
            salesOrder: true,
            dispatch: true,
            lines: { include: { product: true, taxCode: true } },
            paymentAllocations: { include: { customerPayment: true } },
          },
        });

        await this.recordInvoiceAudit(tx, context, invoice.id, 'CUSTOMER_PAYMENT_RECORDED', {
          invoiceReference: invoice.reference,
          paymentId: payment.id,
          paymentReference: payment.reference,
          journalId: journal.id,
          journalReference: journal.reference,
          amountMinor: dto.amountMinor,
          outstandingMinor: updatedInvoice.outstandingMinor,
        });

        return { invoice: updatedInvoice, payment, journal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async reverseCustomerPayment(context: TenantContext, paymentId: string, dto: ReversePaymentDto) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const payment = await tx.customerPayment.findFirst({
          where: { AND: customerPaymentWhere(context), id: paymentId, tenantId: context.tenantId },
          include: { allocations: { include: { invoice: true } } },
        });

        if (!payment) {
          throw new NotFoundException('Customer payment not found for this tenant.');
        }

        if (payment.status === CustomerPaymentStatus.VOIDED) {
          throw new BadRequestException('This payment was already reversed.');
        }

        const journal = await this.finance.reversePaymentJournal(
          context,
          payment,
          BankReconciliationMatchedEntityType.CUSTOMER_PAYMENT,
          dto.reason,
          tx,
        );

        for (const { amountMinor, invoice } of payment.allocations) {
          const outstandingMinor = invoice.outstandingMinor + amountMinor;
          await tx.invoice.update({
            where: { AND: invoiceWhere(context), id: invoice.id },
            data: {
              outstandingMinor,
              paymentStatus:
                outstandingMinor === invoice.grandTotalMinor
                  ? InvoicePaymentStatus.UNPAID
                  : InvoicePaymentStatus.PARTIALLY_PAID,
            },
          });

          await this.recordInvoiceAudit(tx, context, invoice.id, 'CUSTOMER_PAYMENT_REVERSED', {
            invoiceReference: invoice.reference,
            paymentId: payment.id,
            paymentReference: payment.reference,
            journalId: journal.id,
            journalReference: journal.reference,
            amountMinor,
            outstandingMinor,
            reason: dto.reason,
          });
        }

        // The payment stays on record. It only stops counting.
        const reversedPayment = await tx.customerPayment.update({
          where: { AND: customerPaymentWhere(context), id: payment.id },
          data: {
            status: CustomerPaymentStatus.VOIDED,
            voidedAt: new Date(),
            voidedByUserId: context.userId,
            voidReason: dto.reason,
          },
          include: this.customerPaymentInclude(),
        });

        return { payment: reversedPayment, journal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async createOrder(context: TenantContext, dto: CreateSalesOrderDto) {
    const orderDate = dto.orderDate ? new Date(dto.orderDate) : new Date();
    const dueDate = dto.dueDate ? new Date(dto.dueDate) : undefined;

    this.assertDateOrder(orderDate, dueDate);

    return postingTransaction(this.prisma, context, async (tx) => {
      await this.assertCustomer(context, dto.customerId, tx);
      await this.assertBranch(context, dto.branchId, tx);
      await this.assertWarehouse(context, dto.warehouseId, tx, dto.branchId);

      const lineDrafts = await this.buildLineDrafts(context, dto.lines, orderDate, tx);
      const totals = this.calculateTotals(lineDrafts);
      const currencyCode = await this.tenantTransactionCurrency(context, tx, dto.currencyCode);

      const order = await tx.salesOrder.create({
        data: {
          tenantId: context.tenantId,
          reference: await nextDocumentReference(tx, context.tenantId, 'SALES_ORDER'),
          customerId: dto.customerId,
          branchId: dto.branchId,
          warehouseId: dto.warehouseId,
          orderDate,
          dueDate,
          currencyCode,
          subtotalMinor: totals.subtotalMinor,
          taxTotalMinor: totals.taxTotalMinor,
          grandTotalMinor: totals.grandTotalMinor,
          createdByUserId: context.userId,
          lines: { create: lineDrafts },
        },
        include: {
          customer: true,
          branch: true,
          warehouse: true,
          lines: { include: { product: true, unit: true, taxCode: true } },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'SALES_ORDER_CREATED',
          entityType: 'SalesOrder',
          entityId: order.id,
          metadata: {
            reference: order.reference,
            customerId: dto.customerId,
            lineCount: dto.lines.length,
            grandTotalMinor: order.grandTotalMinor,
          },
        },
      });

      return order;
    });
  }

  async updateDraftOrder(context: TenantContext, orderId: string, dto: UpdateSalesOrderDto) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: { AND: salesOrderWhere(context), id: orderId, tenantId: context.tenantId },
        include: { lines: true },
      });

      if (!order) {
        throw new NotFoundException('Sales order not found for this tenant.');
      }

      if (order.status !== SalesOrderStatus.DRAFT) {
        throw new BadRequestException('Only draft sales orders can be updated.');
      }

      const orderDate = dto.orderDate ? new Date(dto.orderDate) : undefined;
      const dueDate = dto.dueDate ? new Date(dto.dueDate) : undefined;

      if (orderDate || dueDate) {
        this.assertDateOrder(orderDate ?? order.orderDate, dueDate ?? order.dueDate ?? undefined);
      }

      if (dto.customerId) {
        await this.assertCustomer(context, dto.customerId, tx);
      }

      const targetBranchId = dto.branchId ?? order.branchId;
      const targetWarehouseId = dto.warehouseId ?? order.warehouseId;

      if (dto.branchId) {
        await this.assertBranch(context, dto.branchId, tx);
      }

      await this.assertWarehouse(context, targetWarehouseId, tx, targetBranchId);

      const lineDrafts = dto.lines
        ? await this.buildLineDrafts(context, dto.lines, orderDate ?? order.orderDate, tx)
        : undefined;
      const totals = lineDrafts ? this.calculateTotals(lineDrafts) : undefined;

      if (lineDrafts) {
        await tx.salesOrderLine.deleteMany({
          where: {
            AND: salesOrderLineWhere(context),
            salesOrderId: order.id,
            tenantId: context.tenantId,
          },
        });
      }

      const updatedOrder = await tx.salesOrder.update({
        where: { AND: salesOrderWhere(context), id: order.id },
        data: {
          customerId: dto.customerId,
          branchId: dto.branchId,
          warehouseId: dto.warehouseId,
          orderDate,
          dueDate,
          currencyCode: dto.currencyCode
            ? await this.tenantTransactionCurrency(context, tx, dto.currencyCode)
            : undefined,
          subtotalMinor: totals?.subtotalMinor,
          taxTotalMinor: totals?.taxTotalMinor,
          grandTotalMinor: totals?.grandTotalMinor,
          lines: lineDrafts ? { create: lineDrafts } : undefined,
        },
        include: {
          customer: true,
          branch: true,
          warehouse: true,
          lines: { include: { product: true, unit: true, taxCode: true } },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'SALES_ORDER_UPDATED',
          entityType: 'SalesOrder',
          entityId: order.id,
          metadata: {
            reference: order.reference,

            lineCount: updatedOrder.lines.length,
          },
        },
      });

      return updatedOrder;
    });
  }

  async submitOrder(context: TenantContext, orderId: string) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: { AND: salesOrderWhere(context), id: orderId, tenantId: context.tenantId },
        include: { lines: true },
      });

      if (!order) {
        throw new NotFoundException('Sales order not found for this tenant.');
      }

      if (order.status !== SalesOrderStatus.DRAFT) {
        throw new BadRequestException('Only draft sales orders can be submitted.');
      }

      if (order.lines.length === 0) {
        throw new BadRequestException('Sales order must have at least one line before submission.');
      }

      const updatedOrder = await tx.salesOrder.update({
        where: { AND: salesOrderWhere(context), id: order.id },
        data: {
          status: SalesOrderStatus.AWAITING_APPROVAL,
          approvalStatus: 'PENDING',
        },
        include: {
          customer: true,
          branch: true,
          warehouse: true,
          lines: { include: { product: true, unit: true, taxCode: true } },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'SALES_ORDER_SUBMITTED',
          entityType: 'SalesOrder',
          entityId: order.id,
          metadata: { reference: order.reference, grandTotalMinor: order.grandTotalMinor },
        },
      });

      return updatedOrder;
    });
  }

  async cancelOrder(context: TenantContext, orderId: string, dto: CancelOrderDto = {}) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const order = await tx.salesOrder.findFirst({
          where: { AND: salesOrderWhere(context), id: orderId, tenantId: context.tenantId },
          include: { lines: true },
        });

        if (!order) {
          throw new NotFoundException('Sales order not found for this tenant.');
        }

        const notApprovedYet =
          order.status === SalesOrderStatus.DRAFT ||
          order.status === SalesOrderStatus.AWAITING_APPROVAL;

        if (
          !notApprovedYet &&
          order.status !== SalesOrderStatus.APPROVED &&
          order.status !== SalesOrderStatus.PARTIALLY_FULFILLED
        ) {
          throw new BadRequestException('This order has nothing left to cancel.');
        }

        if (!notApprovedYet && !dto.reason) {
          throw new BadRequestException('Enter a reason for cancelling an approved order.');
        }

        await this.releaseOrderStock(tx, context, order);

        for (const line of order.lines) {
          await tx.salesOrderLine.update({
            where: { AND: salesOrderLineWhere(context), id: line.id },
            data: {
              cancelledQty: line.baseQty.minus(line.dispatchedQty),
              reservedQty: line.dispatchedQty,
            },
          });
        }

        const partSent = order.lines.some((line) => line.dispatchedQty.gt(0));
        const hadReservedStock =
          order.reservationStatus !== SalesOrderReservationStatus.NOT_RESERVED &&
          order.reservationStatus !== SalesOrderReservationStatus.SHORTAGE;

        const updatedOrder = await tx.salesOrder.update({
          where: { AND: salesOrderWhere(context), id: order.id },
          data: {
            // Whatever was sent still stands, so that order is finished, not cancelled.
            status: partSent ? SalesOrderStatus.FULFILLED : SalesOrderStatus.CANCELLED,
            approvalStatus: notApprovedYet
              ? SalesOrderApprovalStatus.NOT_REQUIRED
              : order.approvalStatus,
            reservationStatus: hadReservedStock
              ? SalesOrderReservationStatus.RELEASED
              : SalesOrderReservationStatus.NOT_RESERVED,
            cancelledAt: new Date(),
            cancelReason: dto.reason || null,
          },
          include: this.orderInclude(),
        });

        await this.recordOrderAudit(tx, context, order.id, 'SALES_ORDER_CANCELLED', {
          reference: order.reference,
          reason: dto.reason || null,
          partSent,
        });

        return updatedOrder;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  // Give back the stock an order is still holding.
  private async releaseOrderStock(
    tx: Prisma.TransactionClient,
    context: TenantContext,
    order: { id: string; reference: string },
  ) {
    const reservations = await tx.stockReservation.findMany({
      where: {
        AND: warehouseRecordWhere(context),
        tenantId: context.tenantId,
        sourceType: 'sales_order',
        sourceId: order.id,
        status: { in: [StockReservationStatus.ACTIVE, StockReservationStatus.PARTIALLY_RELEASED] },
      },
      orderBy: { createdAt: 'asc' },
    });

    for (const reservation of reservations) {
      const heldQty = reservation.quantity
        .minus(reservation.releasedQty)
        .minus(reservation.consumedQty);

      const { count } = await tx.stockBalance.updateMany({
        where: {
          AND: warehouseRecordWhere(context),
          tenantId: context.tenantId,
          productId: reservation.productId,
          warehouseId: reservation.warehouseId,
          reservedQty: { gte: heldQty },
        },
        data: { reservedQty: { decrement: heldQty }, version: { increment: 1 } },
      });

      if (count !== 1) {
        throw new BadRequestException('Reserved stock does not match this order. Nothing changed.');
      }

      await tx.stockReservation.update({
        where: { AND: warehouseRecordWhere(context), id: reservation.id },
        data: {
          releasedQty: reservation.releasedQty.plus(heldQty),
          status: StockReservationStatus.RELEASED,
          releasedAt: new Date(),
        },
      });

      await tx.stockMovement.create({
        data: {
          tenantId: context.tenantId,
          productId: reservation.productId,
          warehouseId: reservation.warehouseId,
          movementType: StockMovementType.RESERVATION_RELEASE,
          quantityDelta: heldQty.negated(),
          sourceType: 'sales_order',
          sourceId: order.id,
          reason: `Sales order ${order.reference} cancelled.`,
          postedByUserId: context.userId,
        },
      });
    }
  }

  async reserveApprovedOrder(context: TenantContext, orderId: string) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const order = await tx.salesOrder.findFirst({
          where: { AND: salesOrderWhere(context), id: orderId, tenantId: context.tenantId },
          include: { lines: { include: { product: true } } },
        });

        if (!order) {
          throw new NotFoundException('Sales order not found for this tenant.');
        }

        if (order.status !== SalesOrderStatus.APPROVED) {
          throw new BadRequestException('Only approved sales orders can reserve stock.');
        }

        if (
          order.reservationStatus !== SalesOrderReservationStatus.NOT_RESERVED &&
          order.reservationStatus !== SalesOrderReservationStatus.SHORTAGE
        ) {
          throw new BadRequestException('Sales order has already been reserved or released.');
        }

        const stockedLines = order.lines.filter((line) => line.product.productType === 'STOCKED');

        if (stockedLines.length === 0) {
          const updatedOrder = await tx.salesOrder.update({
            where: { AND: salesOrderWhere(context), id: order.id },
            data: {
              reservationStatus: SalesOrderReservationStatus.RESERVED,
            },
            include: this.orderInclude(),
          });

          await this.recordOrderAudit(tx, context, order.id, 'SALES_ORDER_RESERVED', {
            reference: order.reference,
            stockedLineCount: 0,
          });

          return { order: updatedOrder, reservations: [], shortages: [] };
        }

        const shortages: ReservationShortage[] = [];
        const balanceByLineId = new Map<string, ReservationContext>();
        const balanceByProductId = new Map<string, StockBalance>();
        const remainingByProductId = new Map<string, Prisma.Decimal>();

        for (const line of stockedLines) {
          const requiredQty = line.baseQty.minus(line.reservedQty).minus(line.cancelledQty);

          if (requiredQty.lte(0)) {
            continue;
          }

          const balance =
            balanceByProductId.get(line.productId) ??
            (await tx.stockBalance.findUnique({
              where: {
                AND: warehouseRecordWhere(context),
                tenantId_productId_warehouseId: {
                  tenantId: context.tenantId,
                  productId: line.productId,
                  warehouseId: order.warehouseId,
                },
              },
            }));

          if (!balance) {
            shortages.push({
              salesOrderLineId: line.id,
              productId: line.productId,
              requiredQty: requiredQty.toString(),
              availableQty: '0',
            });
            continue;
          }

          balanceByProductId.set(line.productId, balance);
          // Repeated commercial lines share the same warehouse stock, even when their prices differ.
          const availableQty =
            remainingByProductId.get(line.productId) ?? this.availableQuantity(balance);
          remainingByProductId.set(line.productId, availableQty.minus(requiredQty));
          balanceByLineId.set(line.id, { balance, requiredQty, availableQty });

          if (availableQty.lt(requiredQty)) {
            shortages.push({
              salesOrderLineId: line.id,
              productId: line.productId,
              requiredQty: requiredQty.toString(),
              availableQty: availableQty.toString(),
            });
          }
        }

        if (shortages.length > 0) {
          const updatedOrder = await tx.salesOrder.update({
            where: { AND: salesOrderWhere(context), id: order.id },
            data: {
              reservationStatus: SalesOrderReservationStatus.SHORTAGE,
            },
            include: this.orderInclude(),
          });

          await this.recordOrderAudit(tx, context, order.id, 'SALES_ORDER_RESERVATION_SHORTAGE', {
            reference: order.reference,
            shortages,
          });

          return { order: updatedOrder, reservations: [], shortages };
        }

        const reservations: StockReservation[] = [];

        for (const line of stockedLines) {
          const reservationContext = balanceByLineId.get(line.id);

          if (!reservationContext || reservationContext.requiredQty.lte(0)) {
            continue;
          }

          const { balance, requiredQty } = reservationContext;
          const updateResult = await tx.stockBalance.updateMany({
            where: { AND: warehouseRecordWhere(context), id: balance.id, version: balance.version },
            data: {
              reservedQty: balance.reservedQty.plus(requiredQty),
              version: { increment: 1 },
            },
          });

          if (updateResult.count !== 1) {
            throw new BadRequestException(
              'Stock balance changed while reserving order. Please retry.',
            );
          }
          balance.reservedQty = balance.reservedQty.plus(requiredQty);
          balance.version += 1;

          const reservation = await tx.stockReservation.create({
            data: {
              tenantId: context.tenantId,
              productId: line.productId,
              warehouseId: order.warehouseId,
              quantity: requiredQty,
              sourceType: 'sales_order',
              sourceId: order.id,
              sourceLineId: line.id,
              createdByUserId: context.userId,
            },
          });

          await tx.salesOrderLine.update({
            where: { AND: salesOrderLineWhere(context), id: line.id },
            data: { reservedQty: line.reservedQty.plus(requiredQty) },
          });

          await tx.stockMovement.create({
            data: {
              tenantId: context.tenantId,
              productId: line.productId,
              warehouseId: order.warehouseId,
              movementType: StockMovementType.RESERVATION,
              quantityDelta: requiredQty,
              sourceType: 'sales_order',
              sourceId: order.id,
              reason: `Sales order ${order.reference} reserved.`,
              postedByUserId: context.userId,
            },
          });

          reservations.push(reservation);
        }

        const updatedOrder = await tx.salesOrder.update({
          where: { AND: salesOrderWhere(context), id: order.id },
          data: {
            reservationStatus: SalesOrderReservationStatus.RESERVED,
          },
          include: this.orderInclude(),
        });

        await this.recordOrderAudit(tx, context, order.id, 'SALES_ORDER_RESERVED', {
          reference: order.reference,
          reservationCount: reservations.length,
        });

        return { order: updatedOrder, reservations, shortages: [] };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async dispatchReservedOrder(context: TenantContext, orderId: string, dto: DispatchSalesOrderDto) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const order = await tx.salesOrder.findFirst({
          where: { AND: salesOrderWhere(context), id: orderId, tenantId: context.tenantId },
          include: { lines: { include: { product: true } } },
        });

        if (!order) {
          throw new NotFoundException('Sales order not found for this tenant.');
        }

        if (
          order.reservationStatus !== SalesOrderReservationStatus.RESERVED ||
          (order.status !== SalesOrderStatus.APPROVED &&
            order.status !== SalesOrderStatus.PARTIALLY_FULFILLED)
        ) {
          throw new BadRequestException('Only reserved approved sales orders can be dispatched.');
        }

        const stockedLines = order.lines.filter((line) => line.product.productType === 'STOCKED');

        if (stockedLines.length === 0) {
          throw new BadRequestException('Sales order has no stocked lines to dispatch.');
        }

        const dispatch = await tx.dispatch.create({
          data: {
            tenantId: context.tenantId,
            reference: dto.reference.toUpperCase(),
            salesOrderId: order.id,
            warehouseId: order.warehouseId,
            postedByUserId: context.userId,
          },
        });

        for (const line of stockedLines) {
          const dispatchQty = line.reservedQty.minus(line.dispatchedQty).minus(line.cancelledQty);

          if (dispatchQty.lte(0)) {
            continue;
          }

          const reservation = await tx.stockReservation.findFirst({
            where: {
              AND: warehouseRecordWhere(context),
              tenantId: context.tenantId,
              sourceType: 'sales_order',
              sourceId: order.id,
              sourceLineId: line.id,
              status: {
                in: [StockReservationStatus.ACTIVE, StockReservationStatus.PARTIALLY_RELEASED],
              },
            },
            orderBy: { createdAt: 'asc' },
          });

          if (!reservation) {
            throw new BadRequestException(
              'Active stock reservation not found for sales order line.',
            );
          }

          const reservationRemainingQty = reservation.quantity
            .minus(reservation.releasedQty)
            .minus(reservation.consumedQty);

          if (reservationRemainingQty.lt(dispatchQty)) {
            throw new BadRequestException(
              'Sales order line reservation is insufficient for dispatch.',
            );
          }

          const balance = await tx.stockBalance.findUnique({
            where: {
              AND: warehouseRecordWhere(context),
              tenantId_productId_warehouseId: {
                tenantId: context.tenantId,
                productId: line.productId,
                warehouseId: order.warehouseId,
              },
            },
          });

          if (
            !balance ||
            balance.onHandQty.lt(dispatchQty) ||
            balance.reservedQty.lt(dispatchQty)
          ) {
            throw new BadRequestException('Reserved warehouse stock is insufficient for dispatch.');
          }

          const updateResult = await tx.stockBalance.updateMany({
            where: { AND: warehouseRecordWhere(context), id: balance.id, version: balance.version },
            data: {
              onHandQty: balance.onHandQty.minus(dispatchQty),
              reservedQty: balance.reservedQty.minus(dispatchQty),
              version: { increment: 1 },
            },
          });

          if (updateResult.count !== 1) {
            throw new BadRequestException(
              'Stock balance changed while dispatching order. Please retry.',
            );
          }

          const nextConsumedQty = reservation.consumedQty.plus(dispatchQty);

          await tx.stockReservation.update({
            where: { AND: warehouseRecordWhere(context), id: reservation.id },
            data: {
              consumedQty: nextConsumedQty,
              status: nextConsumedQty.eq(reservation.quantity.minus(reservation.releasedQty))
                ? StockReservationStatus.CONSUMED
                : StockReservationStatus.ACTIVE,
            },
          });

          await tx.salesOrderLine.update({
            where: { AND: salesOrderLineWhere(context), id: line.id },
            data: { dispatchedQty: line.dispatchedQty.plus(dispatchQty) },
          });

          await tx.dispatchLine.create({
            data: {
              tenantId: context.tenantId,
              dispatchId: dispatch.id,
              salesOrderLineId: line.id,
              productId: line.productId,
              quantity: dispatchQty,
            },
          });

          await tx.stockMovement.create({
            data: {
              tenantId: context.tenantId,
              productId: line.productId,
              warehouseId: order.warehouseId,
              movementType: StockMovementType.DISPATCH,
              quantityDelta: dispatchQty.negated(),
              sourceType: 'dispatch',
              sourceId: dispatch.id,
              reason: dto.note ?? `Sales order ${order.reference} dispatched.`,
              postedByUserId: context.userId,
            },
          });
        }

        const refreshedLines = await tx.salesOrderLine.findMany({
          where: {
            AND: salesOrderLineWhere(context),
            tenantId: context.tenantId,
            salesOrderId: order.id,
          },
          include: { product: true },
        });

        const allStockedLinesFulfilled = refreshedLines
          .filter((line) => line.product.productType === 'STOCKED')
          .every((line) => line.dispatchedQty.plus(line.cancelledQty).gte(line.baseQty));

        const updatedOrder = await tx.salesOrder.update({
          where: { AND: salesOrderWhere(context), id: order.id },
          data: {
            status: allStockedLinesFulfilled
              ? SalesOrderStatus.FULFILLED
              : SalesOrderStatus.PARTIALLY_FULFILLED,
            reservationStatus: allStockedLinesFulfilled
              ? SalesOrderReservationStatus.RELEASED
              : SalesOrderReservationStatus.PARTIALLY_RESERVED,
          },
          include: this.orderInclude(),
        });

        const postedDispatch = await tx.dispatch.findUniqueOrThrow({
          where: { AND: dispatchWhere(context), id: dispatch.id },
          include: {
            warehouse: true,
            lines: { include: { product: true, salesOrderLine: true } },
          },
        });

        await this.recordOrderAudit(tx, context, order.id, 'SALES_ORDER_DISPATCHED', {
          reference: order.reference,
          dispatchId: dispatch.id,
          dispatchReference: dispatch.reference,
        });

        return { order: updatedOrder, dispatch: postedDispatch };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async generateInvoiceFromDispatch(
    context: TenantContext,
    dispatchId: string,
    dto: GenerateInvoiceDto,
  ) {
    const invoiceDate = dto.invoiceDate ? new Date(dto.invoiceDate) : new Date();

    return postingTransaction(this.prisma, context, async (tx) => {
      const dispatch = await tx.dispatch.findFirst({
        where: { AND: dispatchWhere(context), id: dispatchId, tenantId: context.tenantId },
        include: {
          salesOrder: { include: { customer: true } },
          lines: {
            include: {
              product: true,
              salesOrderLine: true,
            },
          },
        },
      });

      if (!dispatch) {
        throw new NotFoundException('Dispatch not found for this tenant.');
      }

      if (dispatch.status !== 'POSTED') {
        throw new BadRequestException('Only posted dispatches can be invoiced.');
      }

      if (dispatch.lines.length === 0) {
        throw new BadRequestException('Dispatch must have at least one line before invoicing.');
      }

      const existingInvoice = await tx.invoice.findUnique({
        where: {
          AND: invoiceWhere(context),
          tenantId_dispatchId: {
            tenantId: context.tenantId,
            dispatchId: dispatch.id,
          },
        },
      });

      if (existingInvoice) {
        throw new BadRequestException('Dispatch already has an invoice.');
      }

      const dueDate =
        dto.dueDate ??
        this.addDays(invoiceDate, dispatch.salesOrder.customer.paymentTermsDays).toISOString();
      this.assertDateOrder(invoiceDate, new Date(dueDate));
      // Different dispatches allocate against amounts committed by earlier invoices.
      await tx.$queryRaw`SELECT "id" FROM "SalesOrder"
        WHERE "tenantId" = ${context.tenantId} AND "id" = ${dispatch.salesOrderId} FOR UPDATE`;
      const invoiceLineDrafts = [];
      const allocations = new Map<
        string,
        { quantity: Prisma.Decimal; subtotalMinor: number; taxMinor: number }
      >();
      for (const line of dispatch.lines) {
        let allocated = allocations.get(line.salesOrderLineId);
        if (!allocated) {
          const previous = await tx.invoiceLine.aggregate({
            where: { tenantId: context.tenantId, salesOrderLineId: line.salesOrderLineId },
            _sum: { quantity: true, lineSubtotalMinor: true, taxTotalMinor: true },
          });
          allocated = {
            quantity: previous._sum.quantity ?? new Prisma.Decimal(0),
            subtotalMinor: previous._sum.lineSubtotalMinor ?? 0,
            taxMinor: previous._sum.taxTotalMinor ?? 0,
          };
        }
        const lineSubtotalMinor = allocateMinorAmount(
          line.salesOrderLine.lineSubtotalMinor,
          line.quantity,
          line.salesOrderLine.baseQty,
          allocated.quantity,
          allocated.subtotalMinor,
        );
        const taxTotalMinor = allocateMinorAmount(
          line.salesOrderLine.taxTotalMinor,
          line.quantity,
          line.salesOrderLine.baseQty,
          allocated.quantity,
          allocated.taxMinor,
        );
        allocations.set(line.salesOrderLineId, {
          quantity: allocated.quantity.plus(line.quantity),
          subtotalMinor: allocated.subtotalMinor + lineSubtotalMinor,
          taxMinor: allocated.taxMinor + taxTotalMinor,
        });
        const lineTotalMinor = lineSubtotalMinor + taxTotalMinor;

        invoiceLineDrafts.push({
          tenantId: context.tenantId,
          salesOrderLineId: line.salesOrderLineId,
          dispatchLineId: line.id,
          productId: line.productId,
          descriptionSnapshot: line.salesOrderLine.descriptionSnapshot,
          quantity: line.quantity,
          unitPriceMinor: line.salesOrderLine.unitPriceMinor,
          taxCodeId: line.salesOrderLine.taxCodeId,
          lineSubtotalMinor,
          taxTotalMinor,
          lineTotalMinor,
        });
      }
      const totals = this.calculateInvoiceTotals(invoiceLineDrafts);

      if (totals.grandTotalMinor <= 0) {
        throw new BadRequestException('Invoice total must be greater than zero.');
      }

      const compliancePolicy = await this.tenantTaxCompliancePolicy(context, tx);
      const invoice = await tx.invoice.create({
        data: {
          tenantId: context.tenantId,
          reference: await nextDocumentReference(tx, context.tenantId, 'INVOICE'),
          customerId: dispatch.salesOrder.customerId,
          salesOrderId: dispatch.salesOrderId,
          dispatchId: dispatch.id,
          invoiceDate,
          dueDate: new Date(dueDate),
          currencyCode: dispatch.salesOrder.currencyCode,
          subtotalMinor: totals.subtotalMinor,
          taxTotalMinor: totals.taxTotalMinor,
          grandTotalMinor: totals.grandTotalMinor,
          outstandingMinor: totals.grandTotalMinor,
          externalValidationStatus: initialInvoiceExternalValidationStatus(compliancePolicy),
          lines: { create: invoiceLineDrafts },
        },
        include: {
          customer: true,
          salesOrder: true,
          dispatch: true,
          lines: { include: { product: true, taxCode: true } },
        },
      });

      await this.recordInvoiceAudit(tx, context, invoice.id, 'INVOICE_GENERATED_FROM_DISPATCH', {
        invoiceReference: invoice.reference,
        dispatchId: dispatch.id,
        dispatchReference: dispatch.reference,
        salesOrderId: dispatch.salesOrderId,
        grandTotalMinor: invoice.grandTotalMinor,
        externalValidationStatus: invoice.externalValidationStatus,
      });

      return invoice;
    });
  }

  approveOrder(context: TenantContext, orderId: string, dto: DecideSalesOrderDto) {
    return this.decideOrder(context, orderId, SalesOrderApprovalDecision.APPROVED, dto);
  }

  rejectOrder(context: TenantContext, orderId: string, dto: DecideSalesOrderDto) {
    return this.decideOrder(context, orderId, SalesOrderApprovalDecision.REJECTED, dto);
  }

  returnOrder(context: TenantContext, orderId: string, dto: DecideSalesOrderDto) {
    return this.decideOrder(context, orderId, SalesOrderApprovalDecision.RETURNED, dto);
  }

  private async decideOrder(
    context: TenantContext,
    orderId: string,
    decision: SalesOrderApprovalDecision,
    dto: DecideSalesOrderDto,
  ) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: { AND: salesOrderWhere(context), id: orderId, tenantId: context.tenantId },
        include: { lines: true },
      });

      if (!order) {
        throw new NotFoundException('Sales order not found for this tenant.');
      }

      if (
        order.status !== SalesOrderStatus.AWAITING_APPROVAL ||
        order.approvalStatus !== SalesOrderApprovalStatus.PENDING
      ) {
        throw new BadRequestException('Only pending sales orders can receive approval decisions.');
      }

      const nextState = this.nextApprovalState(decision);

      await tx.salesOrderApprovalEvent.create({
        data: {
          tenantId: context.tenantId,
          salesOrderId: order.id,
          decision,
          decidedByUserId: context.userId,
          decisionNote: dto.decisionNote,
        },
      });

      const updatedOrder = await tx.salesOrder.update({
        where: { AND: salesOrderWhere(context), id: order.id },
        data: {
          status: nextState.status,
          approvalStatus: nextState.approvalStatus,
        },
        include: {
          customer: true,
          branch: true,
          warehouse: true,
          lines: { include: { product: true, unit: true, taxCode: true } },
          approvalEvents: {
            include: { decidedByUser: { select: { id: true, email: true, displayName: true } } },
            orderBy: { createdAt: 'desc' },
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: `SALES_ORDER_${decision}`,
          entityType: 'SalesOrder',
          entityId: order.id,
          metadata: {
            reference: order.reference,
            decision,
            decisionNote: dto.decisionNote,
          },
        },
      });

      return updatedOrder;
    });
  }

  private nextApprovalState(decision: SalesOrderApprovalDecision) {
    if (decision === SalesOrderApprovalDecision.APPROVED) {
      return {
        status: SalesOrderStatus.APPROVED,
        approvalStatus: SalesOrderApprovalStatus.APPROVED,
      };
    }

    if (decision === SalesOrderApprovalDecision.REJECTED) {
      return {
        status: SalesOrderStatus.REJECTED,
        approvalStatus: SalesOrderApprovalStatus.REJECTED,
      };
    }

    return {
      status: SalesOrderStatus.DRAFT,
      approvalStatus: SalesOrderApprovalStatus.RETURNED,
    };
  }

  private async buildLineDrafts(
    context: TenantContext,
    lines: SalesOrderLineInput[],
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
      const discountMinor = line.discountMinor ?? 0;
      const lineSubtotalMinor = lineAmountMinor(line.unitPriceMinor, orderedQty, discountMinor);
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
        unitPriceMinor: line.unitPriceMinor,
        discountMinor,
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

  private calculateInvoiceTotals(
    lines: Array<{ lineSubtotalMinor: number; taxTotalMinor: number; lineTotalMinor: number }>,
  ) {
    return documentTotals(lines);
  }

  private orderInclude() {
    return {
      customer: true,
      branch: true,
      warehouse: true,
      lines: { include: { product: true, unit: true, taxCode: true } },
      dispatches: {
        include: { lines: { include: { product: true } } },
        orderBy: { postedAt: 'desc' as const },
      },
      approvalEvents: {
        include: { decidedByUser: { select: { id: true, email: true, displayName: true } } },
        orderBy: { createdAt: 'desc' as const },
      },
    };
  }

  private returnInclude() {
    return {
      partner: true,
      approvedByUser: { select: { id: true, email: true, displayName: true } },
      lines: { include: { product: true } },
      creditNote: true,
    };
  }

  private creditNoteInclude() {
    return {
      customer: true,
      invoice: true,
      returnRecord: true,
      lines: {
        include: {
          product: true,
          taxCode: true,
          invoiceLine: true,
          returnLine: true,
        },
      },
    };
  }

  private customerPaymentInclude() {
    return {
      customer: true,
      bankAccount: true,
      allocations: { include: { invoice: true } },
    };
  }

  private buildDateRange(query: SalesReportQueryDto): SalesReportDateRange {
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
      postedAt: filter,
      invoiceDate: filter,
      paymentDate: filter,
      creditNoteDate: filter,
    };
  }

  private reportPeriod(query: SalesReportQueryDto) {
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

  private availableQuantity(balance: {
    onHandQty: Prisma.Decimal;
    reservedQty: Prisma.Decimal;
    quarantinedQty: Prisma.Decimal;
  }) {
    return balance.onHandQty.minus(balance.reservedQty).minus(balance.quarantinedQty);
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
        entityType: 'SalesOrder',
        entityId,
        metadata,
      },
    });
  }

  private async recordInvoiceAudit(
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
        entityType: 'Invoice',
        entityId,
        metadata,
      },
    });
  }

  private async recordReturnAudit(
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
        entityType: 'Return',
        entityId,
        metadata,
      },
    });
  }

  private async recordCreditNoteAudit(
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
        entityType: 'CreditNote',
        entityId,
        metadata,
      },
    });
  }

  private addDays(date: Date, days: number) {
    const result = new Date(date);
    result.setDate(result.getDate() + days);
    return result;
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

  private async assertCustomer(
    context: TenantContext,
    customerId: string,
    tx: Prisma.TransactionClient,
  ) {
    const customer = await tx.partner.findFirst({
      where: {
        id: customerId,
        tenantId: context.tenantId,
        isActive: true,
        partnerType: { in: [PartnerType.CUSTOMER, PartnerType.BOTH] },
      },
    });

    if (!customer) {
      throw new NotFoundException('Customer not found for this tenant.');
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

  private async tenantTaxCompliancePolicy(context: TenantContext, tx: Prisma.TransactionClient) {
    const settings = await tx.tenantMarketSettings.findUnique({
      where: { tenantId: context.tenantId },
      select: {
        countryCode: true,
        taxLabel: true,
        invoiceComplianceJson: true,
      },
    });

    if (settings) {
      return taxCompliancePolicy(settings);
    }

    const tenant = await tx.tenant.findUnique({
      where: { id: context.tenantId },
      select: { countryCode: true },
    });

    return taxCompliancePolicy({ countryCode: tenant?.countryCode ?? 'NG' });
  }

  private async tenantDocumentLocalization(context: TenantContext) {
    const settings = await this.prisma.tenantMarketSettings.findUnique({
      where: { tenantId: context.tenantId },
      select: {
        countryCode: true,
        baseCurrency: true,
        timezone: true,
        locale: true,
        taxLabel: true,
        invoiceComplianceJson: true,
      },
    });

    if (settings) {
      return documentLocalizationSnapshot(settings);
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: context.tenantId },
      select: { countryCode: true, baseCurrency: true },
    });

    return documentLocalizationSnapshot({
      countryCode: tenant?.countryCode ?? 'NG',
      baseCurrency: tenant?.baseCurrency ?? 'USD',
      timezone: 'Africa/Lagos',
      locale: 'en-NG',
    });
  }

  private async tenantTransactionCurrency(
    context: TenantContext,
    tx: Prisma.TransactionClient,
    requestedCurrencyCode?: string,
  ) {
    const baseCurrency = await this.tenantBaseCurrency(context, tx);

    return assertBaseCurrencyOnlyCurrency(requestedCurrencyCode ?? baseCurrency, baseCurrency);
  }

  private assertDateOrder(orderDate: Date, dueDate?: Date) {
    if (dueDate && dueDate < orderDate) {
      throw new BadRequestException('dueDate cannot be before orderDate.');
    }
  }
}
