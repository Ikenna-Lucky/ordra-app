import { assertMoneyMinor } from '../common/money';
import {
  countLineWhere,
  transferWhere,
  warehouseRecordWhere,
  warehouseWhere,
} from '../tenancy/location-access';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockCountStatus, StockMovementType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { postingTransaction } from '../idempotency/posting-transaction';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateStockCountDto } from './dto/create-stock-count.dto';
import { CreateStockTransferDto } from './dto/create-stock-transfer.dto';
import { CreateStockReservationDto } from './dto/create-stock-reservation.dto';
import { PostStockAdjustmentDto } from './dto/post-stock-adjustment.dto';
import { QuarantineStockDto } from './dto/quarantine-stock.dto';
import { RecordStockCountLineDto } from './dto/record-stock-count-line.dto';
import { ReleaseStockReservationDto } from './dto/release-stock-reservation.dto';

const DECIMAL_ZERO = new Prisma.Decimal(0);

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listAvailability(context: TenantContext) {
    const balances = await this.prisma.stockBalance.findMany({
      where: { AND: warehouseRecordWhere(context), tenantId: context.tenantId },
      include: {
        product: { include: { baseUnit: true, category: true } },
        warehouse: { include: { branch: true } },
      },
      orderBy: [{ warehouse: { code: 'asc' } }, { product: { sku: 'asc' } }],
    });

    return balances.map((balance) => ({
      ...balance,
      availableQty: this.availableQuantity(balance),
    }));
  }

  async getProductStockCard(context: TenantContext, productId: string) {
    await this.assertProduct(context, productId);

    return this.prisma.stockMovement.findMany({
      where: { AND: warehouseRecordWhere(context), tenantId: context.tenantId, productId },
      include: {
        product: true,
        warehouse: true,
        postedByUser: { select: { id: true, email: true, displayName: true } },
      },
      orderBy: [{ postedAt: 'desc' }, { createdAt: 'desc' }],
    });
  }

  listReservations(context: TenantContext) {
    return this.prisma.stockReservation.findMany({
      where: { AND: warehouseRecordWhere(context), tenantId: context.tenantId },
      include: {
        product: true,
        warehouse: true,
        createdByUser: { select: { id: true, email: true, displayName: true } },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async reserveStock(context: TenantContext, dto: CreateStockReservationDto) {
    const quantity = new Prisma.Decimal(dto.quantity);

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        await this.assertProduct(context, dto.productId, tx);
        await this.assertWarehouse(context, dto.warehouseId, tx);

        const balance = await tx.stockBalance.findUnique({
          where: {
            AND: warehouseRecordWhere(context),
            tenantId_productId_warehouseId: {
              tenantId: context.tenantId,
              productId: dto.productId,
              warehouseId: dto.warehouseId,
            },
          },
        });

        if (!balance) {
          throw new BadRequestException('No stock balance exists for this product and warehouse.');
        }

        const availableQty = this.availableQuantity(balance);

        if (availableQty.lt(quantity)) {
          throw new BadRequestException('Insufficient available stock for reservation.');
        }

        const updateResult = await tx.stockBalance.updateMany({
          where: { AND: warehouseRecordWhere(context), id: balance.id, version: balance.version },
          data: {
            reservedQty: balance.reservedQty.plus(quantity),
            version: { increment: 1 },
          },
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
            createdByUserId: context.userId,
          },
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
            postedByUserId: context.userId,
          },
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
              movementId: movement.id,
            },
          },
        });

        return { reservation, movement };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async releaseReservation(
    context: TenantContext,
    reservationId: string,
    dto: ReleaseStockReservationDto,
  ) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const reservation = await tx.stockReservation.findFirst({
          where: {
            AND: warehouseRecordWhere(context),
            id: reservationId,
            tenantId: context.tenantId,
          },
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
            AND: warehouseRecordWhere(context),
            tenantId_productId_warehouseId: {
              tenantId: context.tenantId,
              productId: reservation.productId,
              warehouseId: reservation.warehouseId,
            },
          },
        });

        if (!balance || balance.reservedQty.lt(releaseQty)) {
          throw new BadRequestException('Stock balance does not have enough reserved quantity.');
        }

        const updateResult = await tx.stockBalance.updateMany({
          where: { AND: warehouseRecordWhere(context), id: balance.id, version: balance.version },
          data: {
            reservedQty: balance.reservedQty.minus(releaseQty),
            version: { increment: 1 },
          },
        });

        if (updateResult.count !== 1) {
          throw new BadRequestException('Stock balance changed while releasing. Please retry.');
        }

        const nextReleasedQty = reservation.releasedQty.plus(releaseQty);
        const nextRemainingQty = reservation.quantity
          .minus(nextReleasedQty)
          .minus(reservation.consumedQty);

        const updatedReservation = await tx.stockReservation.update({
          where: { AND: warehouseRecordWhere(context), id: reservation.id },
          data: {
            releasedQty: nextReleasedQty,
            status: nextRemainingQty.eq(0) ? 'RELEASED' : 'PARTIALLY_RELEASED',
            releasedAt: nextRemainingQty.eq(0) ? new Date() : reservation.releasedAt,
          },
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
            postedByUserId: context.userId,
          },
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
              movementId: movement.id,
            },
          },
        });

        return { reservation: updatedReservation, movement };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  listTransfers(context: TenantContext) {
    return this.prisma.stockTransfer.findMany({
      where: { AND: transferWhere(context), tenantId: context.tenantId },
      include: {
        sourceWarehouse: true,
        destinationWarehouse: true,
        lines: { include: { product: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createTransfer(context: TenantContext, dto: CreateStockTransferDto) {
    if (dto.sourceWarehouseId === dto.destinationWarehouseId) {
      throw new BadRequestException('Source and destination warehouses must be different.');
    }

    return postingTransaction(this.prisma, context, async (tx) => {
      await this.assertWarehouse(context, dto.sourceWarehouseId, tx);
      await this.assertWarehouse(context, dto.destinationWarehouseId, tx);

      for (const line of dto.lines) {
        await this.assertProduct(context, line.productId, tx);
      }

      const transfer = await tx.stockTransfer.create({
        data: {
          tenantId: context.tenantId,
          reference: dto.reference.toUpperCase(),
          sourceWarehouseId: dto.sourceWarehouseId,
          destinationWarehouseId: dto.destinationWarehouseId,
          requestedByUserId: context.userId,
          lines: {
            create: dto.lines.map((line) => ({
              tenantId: context.tenantId,
              productId: line.productId,
              requestedQty: new Prisma.Decimal(line.requestedQty),
            })),
          },
        },
        include: { lines: true },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'STOCK_TRANSFER_CREATED',
          entityType: 'StockTransfer',
          entityId: transfer.id,
          metadata: {
            reference: transfer.reference,
            sourceWarehouseId: dto.sourceWarehouseId,
            destinationWarehouseId: dto.destinationWarehouseId,
            lineCount: dto.lines.length,
          },
        },
      });

      return transfer;
    });
  }

  async dispatchTransfer(context: TenantContext, transferId: string) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const transfer = await tx.stockTransfer.findFirst({
          where: { AND: transferWhere(context), id: transferId, tenantId: context.tenantId },
          include: { lines: true },
        });

        if (!transfer) {
          throw new NotFoundException('Stock transfer not found for this tenant.');
        }

        if (transfer.status !== 'REQUESTED') {
          throw new BadRequestException('Only requested transfers can be dispatched.');
        }

        for (const line of transfer.lines) {
          const sourceBalance = await tx.stockBalance.findUnique({
            where: {
              AND: warehouseRecordWhere(context),
              tenantId_productId_warehouseId: {
                tenantId: context.tenantId,
                productId: line.productId,
                warehouseId: transfer.sourceWarehouseId,
              },
            },
          });

          if (!sourceBalance) {
            throw new BadRequestException(
              'Source warehouse has no balance for one or more products.',
            );
          }

          const availableQty = this.availableQuantity(sourceBalance);

          if (availableQty.lt(line.requestedQty)) {
            throw new BadRequestException('Insufficient available stock to dispatch transfer.');
          }

          const sourceUpdate = await tx.stockBalance.updateMany({
            where: {
              AND: warehouseRecordWhere(context),
              id: sourceBalance.id,
              version: sourceBalance.version,
            },
            data: {
              onHandQty: sourceBalance.onHandQty.minus(line.requestedQty),
              version: { increment: 1 },
            },
          });

          if (sourceUpdate.count !== 1) {
            throw new BadRequestException('Source stock changed while dispatching. Please retry.');
          }

          await tx.stockBalance.upsert({
            where: {
              tenantId_productId_warehouseId: {
                tenantId: context.tenantId,
                productId: line.productId,
                warehouseId: transfer.destinationWarehouseId,
              },
            },
            update: {
              inTransitInQty: { increment: line.requestedQty },
              version: { increment: 1 },
            },
            create: {
              tenantId: context.tenantId,
              productId: line.productId,
              warehouseId: transfer.destinationWarehouseId,
              inTransitInQty: line.requestedQty,
            },
          });

          await tx.stockTransferLine.update({
            where: { id: line.id },
            data: { dispatchedQty: line.requestedQty },
          });

          await tx.stockMovement.create({
            data: {
              tenantId: context.tenantId,
              productId: line.productId,
              warehouseId: transfer.sourceWarehouseId,
              movementType: StockMovementType.TRANSFER_OUT,
              quantityDelta: line.requestedQty.negated(),
              sourceType: 'stock_transfer',
              sourceId: transfer.id,
              reason: `Transfer ${transfer.reference} dispatched.`,
              postedByUserId: context.userId,
            },
          });
        }

        const updatedTransfer = await tx.stockTransfer.update({
          where: { AND: transferWhere(context), id: transfer.id },
          data: {
            status: 'DISPATCHED',
            dispatchedAt: new Date(),
          },
          include: { lines: true },
        });

        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'STOCK_TRANSFER_DISPATCHED',
            entityType: 'StockTransfer',
            entityId: transfer.id,
            metadata: { reference: transfer.reference },
          },
        });

        return updatedTransfer;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async receiveTransfer(context: TenantContext, transferId: string) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const transfer = await tx.stockTransfer.findFirst({
          where: { AND: transferWhere(context), id: transferId, tenantId: context.tenantId },
          include: { lines: true },
        });

        if (!transfer) {
          throw new NotFoundException('Stock transfer not found for this tenant.');
        }

        if (transfer.status !== 'DISPATCHED' && transfer.status !== 'PARTIALLY_RECEIVED') {
          throw new BadRequestException('Only dispatched transfers can be received.');
        }

        for (const line of transfer.lines) {
          const remainingQty = line.dispatchedQty
            .minus(line.receivedQty)
            .minus(line.resolvedLossQty);

          if (remainingQty.lte(0)) {
            continue;
          }

          const destinationBalance = await tx.stockBalance.findUnique({
            where: {
              AND: warehouseRecordWhere(context),
              tenantId_productId_warehouseId: {
                tenantId: context.tenantId,
                productId: line.productId,
                warehouseId: transfer.destinationWarehouseId,
              },
            },
          });

          if (!destinationBalance || destinationBalance.inTransitInQty.lt(remainingQty)) {
            throw new BadRequestException('Destination in-transit quantity is insufficient.');
          }

          const destinationUpdate = await tx.stockBalance.updateMany({
            where: {
              AND: warehouseRecordWhere(context),
              id: destinationBalance.id,
              version: destinationBalance.version,
            },
            data: {
              inTransitInQty: destinationBalance.inTransitInQty.minus(remainingQty),
              onHandQty: destinationBalance.onHandQty.plus(remainingQty),
              version: { increment: 1 },
            },
          });

          if (destinationUpdate.count !== 1) {
            throw new BadRequestException(
              'Destination stock changed while receiving. Please retry.',
            );
          }

          await tx.stockTransferLine.update({
            where: { id: line.id },
            data: { receivedQty: line.receivedQty.plus(remainingQty) },
          });

          await tx.stockMovement.create({
            data: {
              tenantId: context.tenantId,
              productId: line.productId,
              warehouseId: transfer.destinationWarehouseId,
              movementType: StockMovementType.TRANSFER_IN,
              quantityDelta: remainingQty,
              sourceType: 'stock_transfer',
              sourceId: transfer.id,
              reason: `Transfer ${transfer.reference} received.`,
              postedByUserId: context.userId,
            },
          });
        }

        const updatedTransfer = await tx.stockTransfer.update({
          where: { AND: transferWhere(context), id: transfer.id },
          data: {
            status: 'RECEIVED',
            receivedAt: new Date(),
          },
          include: { lines: true },
        });

        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'STOCK_TRANSFER_RECEIVED',
            entityType: 'StockTransfer',
            entityId: transfer.id,
            metadata: { reference: transfer.reference },
          },
        });

        return updatedTransfer;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async quarantineStock(context: TenantContext, dto: QuarantineStockDto) {
    const quantity = new Prisma.Decimal(dto.quantity);

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        await this.assertProduct(context, dto.productId, tx);
        await this.assertWarehouse(context, dto.warehouseId, tx);

        const balance = await tx.stockBalance.findUnique({
          where: {
            AND: warehouseRecordWhere(context),
            tenantId_productId_warehouseId: {
              tenantId: context.tenantId,
              productId: dto.productId,
              warehouseId: dto.warehouseId,
            },
          },
        });

        if (!balance) {
          throw new BadRequestException('No stock balance exists for this product and warehouse.');
        }

        const availableQty = this.availableQuantity(balance);

        if (availableQty.lt(quantity)) {
          throw new BadRequestException('Insufficient available stock to quarantine.');
        }

        const updateResult = await tx.stockBalance.updateMany({
          where: { AND: warehouseRecordWhere(context), id: balance.id, version: balance.version },
          data: {
            quarantinedQty: balance.quarantinedQty.plus(quantity),
            version: { increment: 1 },
          },
        });

        if (updateResult.count !== 1) {
          throw new BadRequestException('Stock balance changed while quarantining. Please retry.');
        }

        const movement = await tx.stockMovement.create({
          data: {
            tenantId: context.tenantId,
            productId: dto.productId,
            warehouseId: dto.warehouseId,
            movementType: StockMovementType.QUARANTINE_IN,
            quantityDelta: quantity,
            sourceType: dto.sourceType ?? 'quarantine',
            sourceId: dto.sourceId,
            reason: dto.reason ?? 'Stock moved into quarantine.',
            postedByUserId: context.userId,
          },
        });

        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'STOCK_QUARANTINED',
            entityType: 'StockMovement',
            entityId: movement.id,
            metadata: {
              productId: dto.productId,
              warehouseId: dto.warehouseId,
              quantity: quantity.toString(),
            },
          },
        });

        return { movement };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async releaseQuarantinedStock(context: TenantContext, dto: QuarantineStockDto) {
    const quantity = new Prisma.Decimal(dto.quantity);

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        await this.assertProduct(context, dto.productId, tx);
        await this.assertWarehouse(context, dto.warehouseId, tx);

        const balance = await tx.stockBalance.findUnique({
          where: {
            AND: warehouseRecordWhere(context),
            tenantId_productId_warehouseId: {
              tenantId: context.tenantId,
              productId: dto.productId,
              warehouseId: dto.warehouseId,
            },
          },
        });

        if (!balance || balance.quarantinedQty.lt(quantity)) {
          throw new BadRequestException('Insufficient quarantined stock to release.');
        }

        const updateResult = await tx.stockBalance.updateMany({
          where: { AND: warehouseRecordWhere(context), id: balance.id, version: balance.version },
          data: {
            quarantinedQty: balance.quarantinedQty.minus(quantity),
            version: { increment: 1 },
          },
        });

        if (updateResult.count !== 1) {
          throw new BadRequestException(
            'Stock balance changed while releasing quarantine. Please retry.',
          );
        }

        const movement = await tx.stockMovement.create({
          data: {
            tenantId: context.tenantId,
            productId: dto.productId,
            warehouseId: dto.warehouseId,
            movementType: StockMovementType.QUARANTINE_OUT,
            quantityDelta: quantity.negated(),
            sourceType: dto.sourceType ?? 'quarantine',
            sourceId: dto.sourceId,
            reason: dto.reason ?? 'Stock released from quarantine.',
            postedByUserId: context.userId,
          },
        });

        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'STOCK_QUARANTINE_RELEASED',
            entityType: 'StockMovement',
            entityId: movement.id,
            metadata: {
              productId: dto.productId,
              warehouseId: dto.warehouseId,
              quantity: quantity.toString(),
            },
          },
        });

        return { movement };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  listStockCounts(context: TenantContext) {
    return this.prisma.stockCount.findMany({
      where: { AND: warehouseRecordWhere(context), tenantId: context.tenantId },
      include: {
        warehouse: true,
        countedByUser: { select: { id: true, email: true, displayName: true } },
        postedByUser: { select: { id: true, email: true, displayName: true } },
        lines: { include: { product: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createStockCount(context: TenantContext, dto: CreateStockCountDto) {
    const productIds = [...new Set(dto.productIds)];

    return postingTransaction(this.prisma, context, async (tx) => {
      await this.assertWarehouse(context, dto.warehouseId, tx);

      for (const productId of productIds) {
        await this.assertProduct(context, productId, tx);
      }

      const balances = await tx.stockBalance.findMany({
        where: {
          AND: warehouseRecordWhere(context),
          tenantId: context.tenantId,
          warehouseId: dto.warehouseId,
          productId: { in: productIds },
        },
      });

      const balanceByProductId = new Map(
        balances.map((balance) => [balance.productId, balance.onHandQty]),
      );

      const count = await tx.stockCount.create({
        data: {
          tenantId: context.tenantId,
          reference: dto.reference.toUpperCase(),
          warehouseId: dto.warehouseId,
          lines: {
            create: productIds.map((productId) => ({
              tenantId: context.tenantId,
              productId,
              systemQtySnapshot: balanceByProductId.get(productId) ?? DECIMAL_ZERO,
            })),
          },
        },
        include: { lines: { include: { product: true } }, warehouse: true },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'STOCK_COUNT_CREATED',
          entityType: 'StockCount',
          entityId: count.id,
          metadata: {
            reference: count.reference,
            warehouseId: dto.warehouseId,
            lineCount: productIds.length,
          },
        },
      });

      return count;
    });
  }

  async recordStockCountLine(
    context: TenantContext,
    countId: string,
    lineId: string,
    dto: RecordStockCountLineDto,
  ) {
    const physicalQty = new Prisma.Decimal(dto.physicalQty);

    return postingTransaction(this.prisma, context, async (tx) => {
      const line = await tx.stockCountLine.findFirst({
        where: {
          AND: countLineWhere(context),
          id: lineId,
          stockCountId: countId,
          tenantId: context.tenantId,
        },
        include: { stockCount: true, product: true },
      });

      if (!line) {
        throw new NotFoundException('Stock count line not found for this tenant.');
      }

      if (
        line.stockCount.status !== StockCountStatus.DRAFT &&
        line.stockCount.status !== StockCountStatus.COUNTING
      ) {
        throw new BadRequestException('Only draft or counting stock counts can be recorded.');
      }

      // Stock may have moved since the count was opened, so compare with what we have now.
      const balance = await tx.stockBalance.findUnique({
        where: {
          AND: warehouseRecordWhere(context),
          tenantId_productId_warehouseId: {
            tenantId: context.tenantId,
            productId: line.productId,
            warehouseId: line.stockCount.warehouseId,
          },
        },
      });
      const systemQtySnapshot = balance?.onHandQty ?? DECIMAL_ZERO;
      const varianceQty = physicalQty.minus(systemQtySnapshot);

      const updatedLine = await tx.stockCountLine.update({
        where: { AND: countLineWhere(context), id: line.id },
        data: {
          systemQtySnapshot,
          physicalQty,
          varianceQty,
          reason: dto.reason,
        },
        include: { product: true },
      });

      await tx.stockCount.update({
        where: { AND: warehouseRecordWhere(context), id: countId },
        data: {
          status: StockCountStatus.COUNTING,
          countStartedAt: line.stockCount.countStartedAt ?? new Date(),
          countedByUserId: context.userId,
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'STOCK_COUNT_LINE_RECORDED',
          entityType: 'StockCountLine',
          entityId: line.id,
          metadata: {
            stockCountId: countId,
            productId: line.productId,
            systemQty: systemQtySnapshot.toString(),
            physicalQty: physicalQty.toString(),
            varianceQty: varianceQty.toString(),
          },
        },
      });

      return updatedLine;
    });
  }

  async submitStockCount(context: TenantContext, countId: string) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const count = await tx.stockCount.findFirst({
        where: { AND: warehouseRecordWhere(context), id: countId, tenantId: context.tenantId },
        include: { lines: true },
      });

      if (!count) {
        throw new NotFoundException('Stock count not found for this tenant.');
      }

      if (count.status !== StockCountStatus.DRAFT && count.status !== StockCountStatus.COUNTING) {
        throw new BadRequestException('Only draft or counting stock counts can be submitted.');
      }

      if (count.lines.length === 0 || count.lines.some((line) => line.physicalQty === null)) {
        throw new BadRequestException('All stock count lines must be recorded before submission.');
      }

      const updatedCount = await tx.stockCount.update({
        where: { AND: warehouseRecordWhere(context), id: count.id },
        data: { status: StockCountStatus.SUBMITTED },
        include: { lines: { include: { product: true } }, warehouse: true },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'STOCK_COUNT_SUBMITTED',
          entityType: 'StockCount',
          entityId: count.id,
          metadata: { reference: count.reference },
        },
      });

      return updatedCount;
    });
  }

  async postStockCount(context: TenantContext, countId: string) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const count = await tx.stockCount.findFirst({
          where: { AND: warehouseRecordWhere(context), id: countId, tenantId: context.tenantId },
          include: { lines: true },
        });

        if (!count) {
          throw new NotFoundException('Stock count not found for this tenant.');
        }

        if (count.status !== StockCountStatus.SUBMITTED) {
          throw new BadRequestException('Only submitted stock counts can be posted.');
        }

        for (const line of count.lines) {
          if (!line.varianceQty || line.varianceQty.eq(0)) {
            continue;
          }

          const balance = await tx.stockBalance.findUnique({
            where: {
              AND: warehouseRecordWhere(context),
              tenantId_productId_warehouseId: {
                tenantId: context.tenantId,
                productId: line.productId,
                warehouseId: count.warehouseId,
              },
            },
          });

          const nextOnHandQty = (balance?.onHandQty ?? DECIMAL_ZERO).plus(line.varianceQty);

          if (nextOnHandQty.lt(0)) {
            throw new BadRequestException(
              'Stock count posting would create negative on-hand quantity.',
            );
          }

          if (balance) {
            const protectedQty = balance.reservedQty.plus(balance.quarantinedQty);

            if (nextOnHandQty.lt(protectedQty)) {
              throw new BadRequestException(
                'Stock count posting would reduce on-hand below reserved or quarantined quantity.',
              );
            }

            const updateResult = await tx.stockBalance.updateMany({
              where: {
                AND: warehouseRecordWhere(context),
                id: balance.id,
                version: balance.version,
              },
              data: {
                onHandQty: nextOnHandQty,
                version: { increment: 1 },
              },
            });

            if (updateResult.count !== 1) {
              throw new BadRequestException(
                'Stock balance changed while posting count. Please retry.',
              );
            }
          } else {
            await tx.stockBalance.create({
              data: {
                tenantId: context.tenantId,
                productId: line.productId,
                warehouseId: count.warehouseId,
                onHandQty: nextOnHandQty,
              },
            });
          }

          await tx.stockMovement.create({
            data: {
              tenantId: context.tenantId,
              productId: line.productId,
              warehouseId: count.warehouseId,
              movementType: StockMovementType.ADJUSTMENT,
              quantityDelta: line.varianceQty,
              sourceType: 'stock_count',
              sourceId: count.id,
              reason: line.reason ?? `Stock count ${count.reference} variance.`,
              postedByUserId: context.userId,
            },
          });
        }

        const updatedCount = await tx.stockCount.update({
          where: { AND: warehouseRecordWhere(context), id: count.id },
          data: {
            status: StockCountStatus.POSTED,
            postedAt: new Date(),
            postedByUserId: context.userId,
          },
          include: { lines: { include: { product: true } }, warehouse: true },
        });

        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'STOCK_COUNT_POSTED',
            entityType: 'StockCount',
            entityId: count.id,
            metadata: { reference: count.reference },
          },
        });

        return updatedCount;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async postAdjustment(context: TenantContext, dto: PostStockAdjustmentDto) {
    if (dto.costDeltaMinor !== undefined) {
      assertMoneyMinor(dto.costDeltaMinor, 'Stock cost delta', true);
    }
    if (dto.quantityDelta === 0) {
      throw new BadRequestException('quantityDelta cannot be zero.');
    }

    const movementType = dto.movementType ?? StockMovementType.ADJUSTMENT;

    if (
      movementType !== StockMovementType.ADJUSTMENT &&
      movementType !== StockMovementType.OPENING
    ) {
      throw new BadRequestException('Only OPENING and ADJUSTMENT are allowed on this endpoint.');
    }

    const quantityDelta = new Prisma.Decimal(dto.quantityDelta);
    if (!quantityDelta.isFinite() || quantityDelta.decimalPlaces() > 6) {
      throw new BadRequestException(
        'Adjustment quantity must be finite with at most six decimal places.',
      );
    }

    const result = await postingTransaction(this.prisma, context, async (tx) => {
      await this.assertProduct(context, dto.productId, tx);
      await this.assertWarehouse(context, dto.warehouseId, tx);

      // Create the row before locking it so simultaneous first adjustments share the same balance.
      await tx.stockBalance.createMany({
        data: {
          tenantId: context.tenantId,
          productId: dto.productId,
          warehouseId: dto.warehouseId,
        },
        skipDuplicates: true,
      });
      await tx.$queryRaw`SELECT "id" FROM "StockBalance"
        WHERE "tenantId" = ${context.tenantId} AND "productId" = ${dto.productId}
          AND "warehouseId" = ${dto.warehouseId} FOR UPDATE`;
      const existingBalance = await tx.stockBalance.findUnique({
        where: {
          AND: warehouseRecordWhere(context),
          tenantId_productId_warehouseId: {
            tenantId: context.tenantId,
            productId: dto.productId,
            warehouseId: dto.warehouseId,
          },
        },
      });

      if (!existingBalance)
        throw new NotFoundException('Stock balance not found for this location.');
      const nextOnHandQty = existingBalance.onHandQty.plus(quantityDelta);

      if (nextOnHandQty.lt(0)) {
        throw new BadRequestException('Stock adjustment would create negative on-hand quantity.');
      }
      if (nextOnHandQty.lt(existingBalance.reservedQty.plus(existingBalance.quarantinedQty))) {
        throw new BadRequestException(
          'Stock adjustment cannot consume reserved or quarantined stock.',
        );
      }

      const balance = await tx.stockBalance.update({
        where: {
          id: existingBalance.id,
          AND: warehouseRecordWhere(context),
        },
        data: {
          onHandQty: nextOnHandQty,
          version: { increment: 1 },
        },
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
          postedByUserId: context.userId,
        },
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
            balanceId: balance.id,
          },
        },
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
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const product = await tx.product.findFirst({
      where: { id: productId, tenantId: context.tenantId, isActive: true },
    });

    if (!product) {
      throw new NotFoundException('Product not found for this tenant.');
    }
  }

  private async assertWarehouse(
    context: TenantContext,
    warehouseId: string,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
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
  }
}
