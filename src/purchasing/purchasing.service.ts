import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PartnerType,
  Prisma,
  PurchaseOrderApprovalDecision,
  PurchaseOrderApprovalStatus,
  PurchaseOrderStatus,
  StockMovementType,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import {
  CreatePurchaseOrderDto,
  CreatePurchaseOrderLineDto,
} from './dto/create-purchase-order.dto';
import { DecidePurchaseOrderDto } from './dto/decide-purchase-order.dto';
import { ReceivePurchaseOrderDto } from './dto/receive-purchase-order.dto';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto';

type PurchaseOrderLineInput = CreatePurchaseOrderLineDto;
const DECIMAL_ZERO = new Prisma.Decimal(0);

@Injectable()
export class PurchasingService {
  constructor(private readonly prisma: PrismaService) {}

  listOrders(context: TenantContext) {
    return this.prisma.purchaseOrder.findMany({
      where: { tenantId: context.tenantId },
      include: this.orderInclude(),
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOrder(context: TenantContext, orderId: string) {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: orderId, tenantId: context.tenantId },
      include: this.orderInclude(),
    });

    if (!order) {
      throw new NotFoundException('Purchase order not found for this tenant.');
    }

    return order;
  }

  async createOrder(context: TenantContext, dto: CreatePurchaseOrderDto) {
    const orderDate = dto.orderDate ? new Date(dto.orderDate) : new Date();
    const expectedDate = dto.expectedDate ? new Date(dto.expectedDate) : undefined;

    this.assertDateOrder(orderDate, expectedDate);

    return this.prisma.$transaction(async (tx) => {
      await this.assertSupplier(context, dto.supplierId, tx);
      await this.assertBranch(context, dto.branchId, tx);
      await this.assertWarehouse(context, dto.warehouseId, tx, dto.branchId);

      const lineDrafts = await this.buildLineDrafts(context, dto.lines, tx);
      const totals = this.calculateTotals(lineDrafts);

      const order = await tx.purchaseOrder.create({
        data: {
          tenantId: context.tenantId,
          reference: dto.reference.toUpperCase(),
          supplierId: dto.supplierId,
          branchId: dto.branchId,
          warehouseId: dto.warehouseId,
          orderDate,
          expectedDate,
          currencyCode: dto.currencyCode ?? 'NGN',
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

  async updateDraftOrder(
    context: TenantContext,
    orderId: string,
    dto: UpdatePurchaseOrderDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.purchaseOrder.findFirst({
        where: { id: orderId, tenantId: context.tenantId },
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
        const lineDrafts = await this.buildLineDrafts(context, dto.lines, tx);
        totals = this.calculateTotals(lineDrafts);

        await tx.purchaseOrderLine.deleteMany({
          where: { purchaseOrderId: order.id, tenantId: context.tenantId },
        });
        await tx.purchaseOrderLine.createMany({
          data: lineDrafts.map((line) => ({ ...line, purchaseOrderId: order.id })),
        });
      }

      const updatedOrder = await tx.purchaseOrder.update({
        where: { id: order.id },
        data: {
          supplierId,
          branchId,
          warehouseId,
          orderDate,
          expectedDate,
          currencyCode: dto.currencyCode ?? order.currencyCode,
          subtotalMinor: totals.subtotalMinor,
          taxTotalMinor: totals.taxTotalMinor,
          grandTotalMinor: totals.grandTotalMinor,
          version: { increment: 1 },
        },
        include: this.orderInclude(),
      });

      await this.recordOrderAudit(tx, context, order.id, 'PURCHASE_ORDER_UPDATED', {
        reference: updatedOrder.reference,
        version: updatedOrder.version,
      });

      return updatedOrder;
    });
  }

  async submitOrder(context: TenantContext, orderId: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.purchaseOrder.findFirst({
        where: { id: orderId, tenantId: context.tenantId },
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
        where: { id: order.id },
        data: {
          status: PurchaseOrderStatus.AWAITING_APPROVAL,
          approvalStatus: PurchaseOrderApprovalStatus.PENDING,
          version: { increment: 1 },
        },
        include: this.orderInclude(),
      });

      await this.recordOrderAudit(tx, context, order.id, 'PURCHASE_ORDER_SUBMITTED', {
        reference: updatedOrder.reference,
      });

      return updatedOrder;
    });
  }

  async cancelOrder(context: TenantContext, orderId: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.purchaseOrder.findFirst({
        where: { id: orderId, tenantId: context.tenantId },
      });

      if (!order) {
        throw new NotFoundException('Purchase order not found for this tenant.');
      }

      if (
        order.status !== PurchaseOrderStatus.DRAFT &&
        order.status !== PurchaseOrderStatus.AWAITING_APPROVAL
      ) {
        throw new BadRequestException('Only draft or awaiting-approval purchase orders can be cancelled.');
      }

      const updatedOrder = await tx.purchaseOrder.update({
        where: { id: order.id },
        data: {
          status: PurchaseOrderStatus.CANCELLED,
          approvalStatus: PurchaseOrderApprovalStatus.NOT_REQUIRED,
          version: { increment: 1 },
        },
        include: this.orderInclude(),
      });

      await this.recordOrderAudit(tx, context, order.id, 'PURCHASE_ORDER_CANCELLED', {
        reference: updatedOrder.reference,
      });

      return updatedOrder;
    });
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

    return this.prisma.$transaction(
      async (tx) => {
        const order = await tx.purchaseOrder.findFirst({
          where: { id: orderId, tenantId: context.tenantId },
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
            tenantId_reference: {
              tenantId: context.tenantId,
              reference,
            },
          },
        });

        if (duplicateReceipt) {
          throw new BadRequestException('Purchase receipt reference already exists for this tenant.');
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
            throw new BadRequestException('Receipt line must belong to the selected purchase order.');
          }

          const receivedQty = new Prisma.Decimal(line.receivedQty);
          if (receivedQty.lte(0)) {
            throw new BadRequestException('Received quantity must be greater than zero.');
          }

          const remainingQty = orderLine.baseQty.minus(orderLine.receivedQty).minus(orderLine.cancelledQty);
          if (receivedQty.gt(remainingQty)) {
            throw new BadRequestException(
              `Received quantity exceeds remaining ordered quantity for ${orderLine.product.sku}.`,
            );
          }

          const existingBalance = await tx.stockBalance.findUnique({
            where: {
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
              where: { id: existingBalance.id, version: existingBalance.version },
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
            where: { id: orderLine.id },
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
          where: { tenantId: context.tenantId, purchaseOrderId: order.id },
        });
        const allLinesReceived = refreshedLines.every((line) =>
          line.receivedQty.plus(line.cancelledQty).gte(line.baseQty),
        );

        const updatedOrder = await tx.purchaseOrder.update({
          where: { id: order.id },
          data: {
            status: allLinesReceived
              ? PurchaseOrderStatus.RECEIVED
              : PurchaseOrderStatus.PARTIALLY_RECEIVED,
            version: { increment: 1 },
          },
          include: this.orderInclude(),
        });

        const postedReceipt = await tx.purchaseReceipt.findUniqueOrThrow({
          where: { id: receipt.id },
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

  private async decideOrder(
    context: TenantContext,
    orderId: string,
    decision: PurchaseOrderApprovalDecision,
    dto: DecidePurchaseOrderDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.purchaseOrder.findFirst({
        where: { id: orderId, tenantId: context.tenantId },
        include: { lines: true },
      });

      if (!order) {
        throw new NotFoundException('Purchase order not found for this tenant.');
      }

      if (
        order.status !== PurchaseOrderStatus.AWAITING_APPROVAL ||
        order.approvalStatus !== PurchaseOrderApprovalStatus.PENDING
      ) {
        throw new BadRequestException('Only pending purchase orders can receive approval decisions.');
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
        where: { id: order.id },
        data: {
          status: nextState.status,
          approvalStatus: nextState.approvalStatus,
          version: { increment: 1 },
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

      if (line.taxCodeId) {
        await this.assertTaxCode(context, line.taxCodeId, tx);
      }

      const orderedQty = new Prisma.Decimal(line.orderedQty);
      const baseQty = await this.toBaseQuantity(
        context,
        product.id,
        product.baseUnitId,
        unitId,
        orderedQty,
        tx,
      );
      const lineSubtotalMinor = Math.round(line.unitCostMinor * Number(orderedQty));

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
        taxTotalMinor: 0,
        lineTotalMinor: lineSubtotalMinor,
      });
    }

    return drafts;
  }

  private calculateTotals(
    lines: Array<{ lineSubtotalMinor: number; taxTotalMinor: number; lineTotalMinor: number }>,
  ) {
    return lines.reduce(
      (totals, line) => ({
        subtotalMinor: totals.subtotalMinor + line.lineSubtotalMinor,
        taxTotalMinor: totals.taxTotalMinor + line.taxTotalMinor,
        grandTotalMinor: totals.grandTotalMinor + line.lineTotalMinor,
      }),
      { subtotalMinor: 0, taxTotalMinor: 0, grandTotalMinor: 0 },
    );
  }

  private orderInclude() {
    return {
      supplier: true,
      branch: true,
      warehouse: true,
      createdByUser: { select: { id: true, email: true, displayName: true } },
      lines: { include: { product: true, unit: true, taxCode: true } },
      receipts: {
        include: { lines: { include: { product: true } } },
        orderBy: { receivedAt: 'desc' as const },
      },
      approvalEvents: {
        include: { decidedByUser: { select: { id: true, email: true, displayName: true } } },
        orderBy: { createdAt: 'desc' as const },
      },
    };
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

    return quantity.mul(conversion.factor);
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

  private async assertBranch(context: TenantContext, branchId: string, tx: Prisma.TransactionClient) {
    const branch = await tx.branch.findFirst({
      where: { id: branchId, tenantId: context.tenantId, isActive: true },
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
      where: { id: warehouseId, tenantId: context.tenantId, isActive: true },
    });

    if (!warehouse) {
      throw new NotFoundException('Warehouse not found for this tenant.');
    }

    if (branchId && warehouse.branchId && warehouse.branchId !== branchId) {
      throw new BadRequestException('Warehouse does not belong to the selected branch.');
    }
  }

  private async assertTaxCode(
    context: TenantContext,
    taxCodeId: string,
    tx: Prisma.TransactionClient,
  ) {
    const taxCode = await tx.taxCode.findFirst({
      where: { id: taxCodeId, tenantId: context.tenantId, isActive: true },
    });

    if (!taxCode) {
      throw new NotFoundException('Tax code not found for this tenant.');
    }
  }

  private assertDateOrder(startDate: Date, endDate?: Date) {
    if (endDate && endDate < startDate) {
      throw new BadRequestException('Expected date cannot be before order date.');
    }
  }
}
