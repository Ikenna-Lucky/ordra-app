import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto';
import { SalesService } from './sales.service';

@UseGuards(AccessGuard)
@Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('orders')
  @RequirePermission('sales.orders.read')
  listOrders(@Req() request: Request) {
    return this.sales.listOrders(tenantContextFromRequest(request));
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
  @RequirePermission('sales.orders.manage')
  submitOrder(@Req() request: Request, @Param('orderId') orderId: string) {
    return this.sales.submitOrder(tenantContextFromRequest(request), orderId);
  }

  @Post('orders/:orderId/cancel')
  @RequirePermission('sales.orders.manage')
  cancelOrder(@Req() request: Request, @Param('orderId') orderId: string) {
    return this.sales.cancelOrder(tenantContextFromRequest(request), orderId);
  }
}
