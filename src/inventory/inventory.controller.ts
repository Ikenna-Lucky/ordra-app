import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreateStockReservationDto } from './dto/create-stock-reservation.dto';
import { CreateStockTransferDto } from './dto/create-stock-transfer.dto';
import { PostStockAdjustmentDto } from './dto/post-stock-adjustment.dto';
import { QuarantineStockDto } from './dto/quarantine-stock.dto';
import { ReleaseStockReservationDto } from './dto/release-stock-reservation.dto';
import { InventoryService } from './inventory.service';

@UseGuards(AccessGuard)
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('availability')
  @RequirePermission('inventory.read')
  listAvailability(@Req() request: Request) {
    return this.inventory.listAvailability(tenantContextFromRequest(request));
  }

  @Get('products/:productId/stock-card')
  @RequirePermission('inventory.read')
  getProductStockCard(@Req() request: Request, @Param('productId') productId: string) {
    return this.inventory.getProductStockCard(tenantContextFromRequest(request), productId);
  }

  @Post('adjustments')
  @RequirePermission('inventory.manage')
  postAdjustment(@Req() request: Request, @Body() dto: PostStockAdjustmentDto) {
    return this.inventory.postAdjustment(tenantContextFromRequest(request), dto);
  }

  @Get('reservations')
  @RequirePermission('inventory.read')
  listReservations(@Req() request: Request) {
    return this.inventory.listReservations(tenantContextFromRequest(request));
  }

  @Post('reservations')
  @RequirePermission('inventory.manage')
  reserveStock(@Req() request: Request, @Body() dto: CreateStockReservationDto) {
    return this.inventory.reserveStock(tenantContextFromRequest(request), dto);
  }

  @Post('reservations/:reservationId/release')
  @RequirePermission('inventory.manage')
  releaseReservation(
    @Req() request: Request,
    @Param('reservationId') reservationId: string,
    @Body() dto: ReleaseStockReservationDto
  ) {
    return this.inventory.releaseReservation(
      tenantContextFromRequest(request),
      reservationId,
      dto
    );
  }

  @Get('transfers')
  @RequirePermission('inventory.read')
  listTransfers(@Req() request: Request) {
    return this.inventory.listTransfers(tenantContextFromRequest(request));
  }

  @Post('transfers')
  @RequirePermission('inventory.manage')
  createTransfer(@Req() request: Request, @Body() dto: CreateStockTransferDto) {
    return this.inventory.createTransfer(tenantContextFromRequest(request), dto);
  }

  @Post('transfers/:transferId/dispatch')
  @RequirePermission('inventory.manage')
  dispatchTransfer(@Req() request: Request, @Param('transferId') transferId: string) {
    return this.inventory.dispatchTransfer(tenantContextFromRequest(request), transferId);
  }

  @Post('transfers/:transferId/receive')
  @RequirePermission('inventory.manage')
  receiveTransfer(@Req() request: Request, @Param('transferId') transferId: string) {
    return this.inventory.receiveTransfer(tenantContextFromRequest(request), transferId);
  }

  @Post('quarantine')
  @RequirePermission('inventory.manage')
  quarantineStock(@Req() request: Request, @Body() dto: QuarantineStockDto) {
    return this.inventory.quarantineStock(tenantContextFromRequest(request), dto);
  }

  @Post('quarantine/release')
  @RequirePermission('inventory.manage')
  releaseQuarantinedStock(@Req() request: Request, @Body() dto: QuarantineStockDto) {
    return this.inventory.releaseQuarantinedStock(tenantContextFromRequest(request), dto);
  }
}
