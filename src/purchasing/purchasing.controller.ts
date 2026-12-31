import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequireIdempotency } from '../idempotency/require-idempotency.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CancelOrderDto } from '../common/dto/cancel-order.dto';
import { ReversePaymentDto } from '../common/dto/reverse-payment.dto';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto';
import { DecidePurchaseOrderDto } from './dto/decide-purchase-order.dto';
import { GenerateSupplierBillDto } from './dto/generate-supplier-bill.dto';
import { PostSupplierBillDto } from './dto/post-supplier-bill.dto';
import { PurchasingReportQueryDto } from './dto/purchasing-report-query.dto';
import { ReceivePurchaseOrderDto } from './dto/receive-purchase-order.dto';
import { RecordSupplierPaymentDto } from './dto/record-supplier-payment.dto';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto';
import { SearchPurchaseOrdersQueryDto } from './dto/search-purchase-orders-query.dto';
import { PurchasingService } from './purchasing.service';

@UseGuards(AccessGuard)
@Controller('purchasing')
export class PurchasingController {
  constructor(private readonly purchasing: PurchasingService) {}

  @Get('reports/control-summary')
  @RequirePermission('purchasing.orders.read')
  getPurchasingControlSummary(@Req() request: Request, @Query() query: PurchasingReportQueryDto) {
    return this.purchasing.getPurchasingControlSummary(tenantContextFromRequest(request), query);
  }

  @Get('reports/payables-aging')
  @RequirePermission('purchasing.orders.read')
  getPayablesAging(@Req() request: Request, @Query() query: PurchasingReportQueryDto) {
    return this.purchasing.getPayablesAging(tenantContextFromRequest(request), query);
  }

  @Get('reports/purchasing-exceptions')
  @RequirePermission('purchasing.orders.read')
  getPurchasingExceptions(@Req() request: Request, @Query() query: PurchasingReportQueryDto) {
    return this.purchasing.getPurchasingExceptions(tenantContextFromRequest(request), query);
  }

  @Get('orders')
  @RequirePermission('purchasing.orders.read')
  listOrders(@Req() request: Request) {
    return this.purchasing.listOrders(tenantContextFromRequest(request));
  }

  // Keep this above orders/:orderId, or "search" is read as an order id.
  @Get('orders/search')
  @RequirePermission('purchasing.orders.read')
  searchOrders(@Req() request: Request, @Query() query: SearchPurchaseOrdersQueryDto) {
    return this.purchasing.searchOrders(tenantContextFromRequest(request), query);
  }

  @Get('orders/:orderId')
  @RequirePermission('purchasing.orders.read')
  getOrder(@Req() request: Request, @Param('orderId') orderId: string) {
    return this.purchasing.getOrder(tenantContextFromRequest(request), orderId);
  }

  @Get('supplier-bills')
  @RequirePermission('purchasing.orders.read')
  listSupplierBills(@Req() request: Request) {
    return this.purchasing.listSupplierBills(tenantContextFromRequest(request));
  }

  @Get('supplier-bills/:billId')
  @RequirePermission('purchasing.orders.read')
  getSupplierBill(@Req() request: Request, @Param('billId') billId: string) {
    return this.purchasing.getSupplierBill(tenantContextFromRequest(request), billId);
  }

  @Get('payments')
  @RequirePermission('purchasing.orders.read')
  listSupplierPayments(@Req() request: Request) {
    return this.purchasing.listSupplierPayments(tenantContextFromRequest(request));
  }

  @Get('payments/:paymentId')
  @RequirePermission('purchasing.orders.read')
  getSupplierPayment(@Req() request: Request, @Param('paymentId') paymentId: string) {
    return this.purchasing.getSupplierPayment(tenantContextFromRequest(request), paymentId);
  }

  @Post('payments/:paymentId/reverse')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  reverseSupplierPayment(
    @Req() request: Request,
    @Param('paymentId') paymentId: string,
    @Body() dto: ReversePaymentDto,
  ) {
    return this.purchasing.reverseSupplierPayment(
      tenantContextFromRequest(request),
      paymentId,
      dto,
    );
  }

  @Post('supplier-bills/:billId/post')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  postSupplierBill(
    @Req() request: Request,
    @Param('billId') billId: string,
    @Body() dto: PostSupplierBillDto,
  ) {
    return this.purchasing.postSupplierBill(tenantContextFromRequest(request), billId, dto);
  }

  @Post('supplier-bills/:billId/payments')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  recordSupplierPayment(
    @Req() request: Request,
    @Param('billId') billId: string,
    @Body() dto: RecordSupplierPaymentDto,
  ) {
    return this.purchasing.recordSupplierPayment(tenantContextFromRequest(request), billId, dto);
  }

  @Post('orders')
  @RequirePermission('purchasing.orders.manage')
  createOrder(@Req() request: Request, @Body() dto: CreatePurchaseOrderDto) {
    return this.purchasing.createOrder(tenantContextFromRequest(request), dto);
  }

  @Patch('orders/:orderId')
  @RequirePermission('purchasing.orders.manage')
  updateDraftOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: UpdatePurchaseOrderDto,
  ) {
    return this.purchasing.updateDraftOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/submit')
  @RequireIdempotency()
  @RequirePermission('purchasing.orders.manage')
  submitOrder(@Req() request: Request, @Param('orderId') orderId: string) {
    return this.purchasing.submitOrder(tenantContextFromRequest(request), orderId);
  }

  @Post('orders/:orderId/cancel')
  @RequireIdempotency()
  @RequirePermission('purchasing.orders.manage')
  cancelOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: CancelOrderDto,
  ) {
    return this.purchasing.cancelOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/approve')
  @RequireIdempotency()
  @RequirePermission('purchasing.orders.approve')
  approveOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: DecidePurchaseOrderDto,
  ) {
    return this.purchasing.approveOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/reject')
  @RequireIdempotency()
  @RequirePermission('purchasing.orders.approve')
  rejectOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: DecidePurchaseOrderDto,
  ) {
    return this.purchasing.rejectOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/return')
  @RequireIdempotency()
  @RequirePermission('purchasing.orders.approve')
  returnOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: DecidePurchaseOrderDto,
  ) {
    return this.purchasing.returnOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('orders/:orderId/receive')
  @RequireIdempotency()
  @RequirePermission('inventory.manage')
  receiveOrder(
    @Req() request: Request,
    @Param('orderId') orderId: string,
    @Body() dto: ReceivePurchaseOrderDto,
  ) {
    return this.purchasing.receiveOrder(tenantContextFromRequest(request), orderId, dto);
  }

  @Post('receipts/:receiptId/bill')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  generateSupplierBillFromReceipt(
    @Req() request: Request,
    @Param('receiptId') receiptId: string,
    @Body() dto: GenerateSupplierBillDto,
  ) {
    return this.purchasing.generateSupplierBillFromReceipt(
      tenantContextFromRequest(request),
      receiptId,
      dto,
    );
  }
}
