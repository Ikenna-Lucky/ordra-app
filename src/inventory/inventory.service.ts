import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockMovementType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { PostStockAdjustmentDto } from './dto/post-stock-adjustment.dto';

const DECIMAL_ZERO = new Prisma.Decimal(0);

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  async listAvailability(context: TenantContext) {
    const balances = await this.prisma.stockBalance.findMany({
      where: { tenantId: context.tenantId },
      include: {
        product: { include: { baseUnit: true, category: true } },
        warehouse: { include: { branch: true } }
      },
      orderBy: [{ warehouse: { code: 'asc' } }, { product: { sku: 'asc' } }]
    });

    return balances.map((balance) => ({
      ...balance,
      availableQty: this.availableQuantity(balance)
    }));
  }

  async getProductStockCard(context: TenantContext, productId: string) {
    await this.assertProduct(context, productId);

    return this.prisma.stockMovement.findMany({
      where: { tenantId: context.tenantId, productId },
      include: {
        product: true,
        warehouse: true,
        postedByUser: { select: { id: true, email: true, displayName: true } }
      },
      orderBy: [{ postedAt: 'desc' }, { createdAt: 'desc' }]
    });
  }

  async postAdjustment(context: TenantContext, dto: PostStockAdjustmentDto) {
    if (dto.quantityDelta === 0) {
      throw new BadRequestException('quantityDelta cannot be zero.');
    }

    const movementType = dto.movementType ?? StockMovementType.ADJUSTMENT;

    if (movementType !== StockMovementType.ADJUSTMENT && movementType !== StockMovementType.OPENING) {
      throw new BadRequestException('Only OPENING and ADJUSTMENT are allowed on this endpoint.');
    }

    const quantityDelta = new Prisma.Decimal(dto.quantityDelta);

    const result = await this.prisma.$transaction(async (tx) => {
      await this.assertProduct(context, dto.productId, tx);
      await this.assertWarehouse(context, dto.warehouseId, tx);

      const existingBalance = await tx.stockBalance.findUnique({
        where: {
          tenantId_productId_warehouseId: {
            tenantId: context.tenantId,
            productId: dto.productId,
            warehouseId: dto.warehouseId
          }
        }
      });

      const nextOnHandQty = (existingBalance?.onHandQty ?? DECIMAL_ZERO).plus(quantityDelta);

      if (nextOnHandQty.lt(0)) {
        throw new BadRequestException('Stock adjustment would create negative on-hand quantity.');
      }

      const balance = await tx.stockBalance.upsert({
        where: {
          tenantId_productId_warehouseId: {
            tenantId: context.tenantId,
            productId: dto.productId,
            warehouseId: dto.warehouseId
          }
        },
        update: {
          onHandQty: nextOnHandQty,
          version: { increment: 1 }
        },
        create: {
          tenantId: context.tenantId,
          productId: dto.productId,
          warehouseId: dto.warehouseId,
          onHandQty: nextOnHandQty
        }
      });

      const movement = await tx.stockMovement.create({
        data: {
          tenantId: context.tenantId,
          productId: dto.productId,
          warehouseId: dto.warehouseId,
          movementType,
          quantityDelta,
          costDeltaMinor: dto.costDeltaMinor,
          sourceType: dto.sourceType ?? movementType.toLowerCase(),
          sourceId: dto.sourceId,
          reason: dto.reason,
          postedByUserId: context.userId
        }
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'STOCK_ADJUSTMENT_POSTED',
          entityType: 'StockMovement',
          entityId: movement.id,
          metadata: {
            productId: dto.productId,
            warehouseId: dto.warehouseId,
            movementType,
            quantityDelta: quantityDelta.toString(),
            balanceId: balance.id
          }
        }
      });

      return { balance, movement };
    });

    return result;
  }

  private availableQuantity(balance: {
    onHandQty: Prisma.Decimal;
    reservedQty: Prisma.Decimal;
    quarantinedQty: Prisma.Decimal;
  }) {
    return balance.onHandQty.minus(balance.reservedQty).minus(balance.quarantinedQty);
  }

  private async assertProduct(
    context: TenantContext,
    productId: string,
    tx: Prisma.TransactionClient | PrismaService = this.prisma
  ) {
    const product = await tx.product.findFirst({
      where: { id: productId, tenantId: context.tenantId, isActive: true }
    });

    if (!product) {
      throw new NotFoundException('Product not found for this tenant.');
    }
  }

  private async assertWarehouse(
    context: TenantContext,
    warehouseId: string,
    tx: Prisma.TransactionClient | PrismaService = this.prisma
  ) {
    const warehouse = await tx.warehouse.findFirst({
      where: { id: warehouseId, tenantId: context.tenantId, isActive: true }
    });

    if (!warehouse) {
      throw new NotFoundException('Warehouse not found for this tenant.');
    }
  }
}
