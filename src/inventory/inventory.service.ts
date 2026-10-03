import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockMovementType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateStockReservationDto } from './dto/create-stock-reservation.dto';
import { PostStockAdjustmentDto } from './dto/post-stock-adjustment.dto';
import { ReleaseStockReservationDto } from './dto/release-stock-reservation.dto';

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

  listReservations(context: TenantContext) {
    return this.prisma.stockReservation.findMany({
      where: { tenantId: context.tenantId },
      include: {
        product: true,
        warehouse: true,
        createdByUser: { select: { id: true, email: true, displayName: true } }
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }]
    });
  }

  async reserveStock(context: TenantContext, dto: CreateStockReservationDto) {
    const quantity = new Prisma.Decimal(dto.quantity);

    return this.prisma.$transaction(
      async (tx) => {
        await this.assertProduct(context, dto.productId, tx);
        await this.assertWarehouse(context, dto.warehouseId, tx);

        const balance = await tx.stockBalance.findUnique({
          where: {
            tenantId_productId_warehouseId: {
              tenantId: context.tenantId,
              productId: dto.productId,
              warehouseId: dto.warehouseId
            }
          }
        });

        if (!balance) {
          throw new BadRequestException('No stock balance exists for this product and warehouse.');
        }

        const availableQty = this.availableQuantity(balance);

        if (availableQty.lt(quantity)) {
          throw new BadRequestException('Insufficient available stock for reservation.');
        }

        const updateResult = await tx.stockBalance.updateMany({
          where: {
            id: balance.id,
            version: balance.version
          },
          data: {
            reservedQty: balance.reservedQty.plus(quantity),
            version: { increment: 1 }
          }
        });

        if (updateResult.count !== 1) {
          throw new BadRequestException('Stock balance changed while reserving. Please retry.');
        }

        const reservation = await tx.stockReservation.create({
          data: {
            tenantId: context.tenantId,
            productId: dto.productId,
            warehouseId: dto.warehouseId,
            quantity,
            sourceType: dto.sourceType,
            sourceId: dto.sourceId,
            sourceLineId: dto.sourceLineId,
            createdByUserId: context.userId
          }
        });

        const movement = await tx.stockMovement.create({
          data: {
            tenantId: context.tenantId,
            productId: dto.productId,
            warehouseId: dto.warehouseId,
            movementType: StockMovementType.RESERVATION,
            quantityDelta: quantity,
            sourceType: dto.sourceType,
            sourceId: reservation.id,
            reason: 'Stock reserved.',
            postedByUserId: context.userId
          }
        });

        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'STOCK_RESERVED',
            entityType: 'StockReservation',
            entityId: reservation.id,
            metadata: {
              productId: dto.productId,
              warehouseId: dto.warehouseId,
              quantity: quantity.toString(),
              sourceType: dto.sourceType,
              sourceId: dto.sourceId,
              movementId: movement.id
            }
          }
        });

        return { reservation, movement };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  }

  async releaseReservation(
    context: TenantContext,
    reservationId: string,
    dto: ReleaseStockReservationDto
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const reservation = await tx.stockReservation.findFirst({
          where: {
            id: reservationId,
            tenantId: context.tenantId
          }
        });

        if (!reservation) {
          throw new NotFoundException('Stock reservation not found for this tenant.');
        }

        if (!['ACTIVE', 'PARTIALLY_RELEASED'].includes(reservation.status)) {
          throw new BadRequestException('Only active reservations can be released.');
        }

        const remainingQty = reservation.quantity
          .minus(reservation.releasedQty)
          .minus(reservation.consumedQty);
        const releaseQty = dto.quantity ? new Prisma.Decimal(dto.quantity) : remainingQty;

        if (releaseQty.lte(0) || releaseQty.gt(remainingQty)) {
          throw new BadRequestException('Release quantity exceeds remaining reserved quantity.');
        }

        const balance = await tx.stockBalance.findUnique({
          where: {
            tenantId_productId_warehouseId: {
              tenantId: context.tenantId,
              productId: reservation.productId,
              warehouseId: reservation.warehouseId
            }
          }
        });

        if (!balance || balance.reservedQty.lt(releaseQty)) {
          throw new BadRequestException('Stock balance does not have enough reserved quantity.');
        }

        const updateResult = await tx.stockBalance.updateMany({
          where: {
            id: balance.id,
            version: balance.version
          },
          data: {
            reservedQty: balance.reservedQty.minus(releaseQty),
            version: { increment: 1 }
          }
        });

        if (updateResult.count !== 1) {
          throw new BadRequestException('Stock balance changed while releasing. Please retry.');
        }

        const nextReleasedQty = reservation.releasedQty.plus(releaseQty);
        const nextRemainingQty = reservation.quantity
          .minus(nextReleasedQty)
          .minus(reservation.consumedQty);

        const updatedReservation = await tx.stockReservation.update({
          where: { id: reservation.id },
          data: {
            releasedQty: nextReleasedQty,
            status: nextRemainingQty.eq(0) ? 'RELEASED' : 'PARTIALLY_RELEASED',
            releasedAt: nextRemainingQty.eq(0) ? new Date() : reservation.releasedAt
          }
        });

        const movement = await tx.stockMovement.create({
          data: {
            tenantId: context.tenantId,
            productId: reservation.productId,
            warehouseId: reservation.warehouseId,
            movementType: StockMovementType.RESERVATION_RELEASE,
            quantityDelta: releaseQty.negated(),
            sourceType: reservation.sourceType,
            sourceId: reservation.id,
            reason: dto.reason ?? 'Stock reservation released.',
            postedByUserId: context.userId
          }
        });

        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'STOCK_RESERVATION_RELEASED',
            entityType: 'StockReservation',
            entityId: reservation.id,
            metadata: {
              releaseQty: releaseQty.toString(),
              movementId: movement.id
            }
          }
        });

        return { reservation: updatedReservation, movement };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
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
