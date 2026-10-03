import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { PostStockAdjustmentDto } from './dto/post-stock-adjustment.dto';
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
}
