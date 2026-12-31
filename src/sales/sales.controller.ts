import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequireIdempotency } from '../idempotency/require-idempotency.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CancelOrderDto } from '../common/dto/cancel-order.dto';
import { ReversePaymentDto } from '../common/dto/reverse-payment.dto';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreateCustomerReturnDto } from './dto/create-customer-return.dto';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { DecideSalesOrderDto } from './dto/decide-sales-order.dto';
import { DispatchSalesOrderDto } from './dto/dispatch-sales-order.dto';
import { GenerateCreditNoteDto } from './dto/generate-credit-note.dto';
import { GenerateInvoiceDto } from './dto/generate-invoice.dto';
import { ReceiveCustomerReturnDto } from './dto/receive-customer-return.dto';
import { RecordInvoicePaymentDto } from './dto/record-invoice-payment.dto';
import { SalesReportQueryDto } from './dto/sales-report-query.dto';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto';
import { SearchSalesOrdersQueryDto } from './dto/search-sales-orders-query.dto';
import { SalesService } from './sales.service';

@UseGuards(AccessGuard)
@Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('reports/control-summary')
  @RequirePermission('sales.orders.read')
  getSalesControlSummary(@Req() request: Request, @Query() query: SalesReportQueryDto) {
    return this.sales.getSalesControlSummary(tenantContextFromRequest(request), query);
  }

  @Get('reports/monthly')
  @RequirePermission('sales.orders.read')
  getMonthlySales(@Req() request: Request, @Query() query: SalesReportQueryDto) {
    return this.sales.getMonthlySales(tenantContextFromRequest(request), query);
  }

  @Get('reports/receivables-aging')
  @RequirePermission('sales.orders.read')
  getReceivablesAging(@Req() request: Request, @Query() query: SalesReportQueryDto) {
    return this.sales.getReceivablesAging(tenantContextFromRequest(request), query);
  }

  @Get('reports/fulfilment-exceptions')
  @RequirePermission('sales.orders.read')
  getFulfilmentExceptions(@Req() request: Request, @Query() query: SalesReportQueryDto) {
    return this.sales.getFulfilmentExceptions(tenantContextFromRequest(request), query);
  }

  @Get('orders')
  @RequirePermission('sales.orders.read')
  listOrders(@Req() request: Request) {
    return this.sales.listOrders(tenantContextFromRequest(request));
  }

  // Keep this above orders/:orderId, or "search" is read as an order id.
  @Get('orders/search')
  @RequirePermission('sales.orders.read')
  searchOrders(@Req() request: Request, @Query() query: SearchSalesOrdersQueryDto) {
    return this.sales.searchOrders(tenantContextFromRequest(request), query);
  }

  @Get('orders/:orderId')
  @RequirePermission('sales.orders.read')
  getOrder(@Req() request: Request, @Param('orderId') orderId: string) {
    return this.sales.getOrder(tenantContextFromRequest(request), orderId);
  }

  @Post('orders')
  @RequirePermission('sales.orders.manage')
  createOrder(@Req() request: Request, @Body() dto: CreateSalesOrderDto) {
    return this.sales.createOrder(tenantContextFromRequest(request), dto);
  }

  @Patch('orders/:orderId')
  @RequirePermission('sales.orders.manage')
  updateDraftOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: UpdateSalesOrderDto,
  ) {
    return this.sales.updateDraftOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/submit')
  @RequireIdempotency()
  @RequirePermission('sales.orders.manage')
  submitOrder(@Req() request: Request, @Param('orderId') orderId: string) {
    return this.sales.submitOrder(tenantContextFromRequest(request), orderId);
  }

  @Post('orders/:orderId/cancel')
  @RequireIdempotency()
  @RequirePermission('sales.orders.manage')
  cancelOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: CancelOrderDto,
  ) {
    return this.sales.cancelOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/approve')
  @RequireIdempotency()
  @RequirePermission('sales.orders.approve')
  approveOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: DecideSalesOrderDto,
  ) {
    return this.sales.approveOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/reject')
  @RequireIdempotency()
  @RequirePermission('sales.orders.approve')
  rejectOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: DecideSalesOrderDto,
  ) {
    return this.sales.rejectOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/return')
  @RequireIdempotency()
  @RequirePermission('sales.orders.approve')
  returnOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: DecideSalesOrderDto,
  ) {
    return this.sales.returnOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/reserve')
  @RequireIdempotency()
  @RequirePermission('inventory.manage')
  reserveApprovedOrder(@Req() request: Request, @Param('orderId') orderId: string) {
    return this.sales.reserveApprovedOrder(tenantContextFromRequest(request), orderId);
  }

  @Post('orders/:orderId/dispatch')
  @RequireIdempotency()
  @RequirePermission('inventory.manage')
  dispatchReservedOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: DispatchSalesOrderDto,
  ) {
    return this.sales.dispatchReservedOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Get('invoices')
  @RequirePermission('sales.orders.read')
  listInvoices(@Req() request: Request) {
    return this.sales.listInvoices(tenantContextFromRequest(request));
  }

  @Get('credit-notes')
  @RequirePermission('sales.orders.read')
  listCreditNotes(@Req() request: Request) {
    return this.sales.listCreditNotes(tenantContextFromRequest(request));
  }

  @Get('credit-notes/:creditNoteId')
  @RequirePermission('sales.orders.read')
  getCreditNote(@Req() request: Request, @Param('creditNoteId') creditNoteId: string) {
    return this.sales.getCreditNote(tenantContextFromRequest(request), creditNoteId);
  }

  @Post('credit-notes/:creditNoteId/post')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  postCreditNote(@Req() request: Request, @Param('creditNoteId') creditNoteId: string) {
    return this.sales.postCreditNote(tenantContextFromRequest(request), creditNoteId);
  }

  @Get('payments')
  @RequirePermission('sales.orders.read')
  listCustomerPayments(@Req() request: Request) {
    return this.sales.listCustomerPayments(tenantContextFromRequest(request));
  }

  @Get('payments/:paymentId')
  @RequirePermission('sales.orders.read')
  getCustomerPayment(@Req() request: Request, @Param('paymentId') paymentId: string) {
    return this.sales.getCustomerPayment(tenantContextFromRequest(request), paymentId);
  }

  @Post('payments/:paymentId/reverse')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  reverseCustomerPayment(
    @Req() request: Request,
    @Param('paymentId') paymentId: string,
    @Body() dto: ReversePaymentDto,
  ) {
    return this.sales.reverseCustomerPayment(tenantContextFromRequest(request), paymentId, dto);
  }

  @Get('returns')
  @RequirePermission('sales.orders.read')
  listReturns(@Req() request: Request) {
    return this.sales.listReturns(tenantContextFromRequest(request));
  }

  @Get('returns/:returnId')
  @RequirePermission('sales.orders.read')
  getReturn(@Req() request: Request, @Param('returnId') returnId: string) {
    return this.sales.getReturn(tenantContextFromRequest(request), returnId);
  }

  @Post('returns/customer')
  @RequirePermission('sales.orders.manage')
  createCustomerReturn(@Req() request: Request, @Body() dto: CreateCustomerReturnDto) {
    return this.sales.createCustomerReturn(tenantContextFromRequest(request), dto);
  }

  @Post('returns/:returnId/receive')
  @RequireIdempotency()
  @RequirePermission('inventory.manage')
  receiveCustomerReturn(
    @Req() request: Request,
    @Param('returnId') returnId: string,
    @Body() dto: ReceiveCustomerReturnDto,
  ) {
    return this.sales.receiveCustomerReturn(tenantContextFromRequest(request), returnId, dto);
  }

  @Post('returns/:returnId/credit-note')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  generateCreditNoteFromReturn(
    @Req() request: Request,
    @Param('returnId') returnId: string,
    @Body() dto: GenerateCreditNoteDto,
  ) {
    return this.sales.generateCreditNoteFromReturn(
      tenantContextFromRequest(request),
      returnId,
      dto,
    );
  }

  @Get('invoices/:invoiceId')
  @RequirePermission('sales.orders.read')
  getInvoice(@Req() request: Request, @Param('invoiceId') invoiceId: string) {
    return this.sales.getInvoice(tenantContextFromRequest(request), invoiceId);
  }

  @Post('invoices/:invoiceId/post')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  postInvoice(@Req() request: Request, @Param('invoiceId') invoiceId: string) {
    return this.sales.postInvoice(tenantContextFromRequest(request), invoiceId);
  }

  @Post('invoices/:invoiceId/payments')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  recordInvoicePayment(
    @Req() request: Request,
    @Param('invoiceId') invoiceId: string,
    @Body() dto: RecordInvoicePaymentDto,
  ) {
    return this.sales.recordInvoicePayment(tenantContextFromRequest(request), invoiceId, dto);
  }

  @Post('dispatches/:dispatchId/invoice')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  generateInvoiceFromDispatch(
    @Req() request: Request,
    @Param('dispatchId') dispatchId: string,
    @Body() dto: GenerateInvoiceDto,
  ) {
    return this.sales.generateInvoiceFromDispatch(
      tenantContextFromRequest(request),
      dispatchId,
      dto,
    );
  }
}
