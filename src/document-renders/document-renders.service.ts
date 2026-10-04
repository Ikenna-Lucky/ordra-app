import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  BackgroundJobType,
  DocumentRenderEntityType,
  DocumentRenderStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { RequestDocumentRenderDto } from './dto/request-document-render.dto';

@Injectable()
export class DocumentRendersService {
  constructor(private readonly prisma: PrismaService) {}

  listDocumentRenders(context: TenantContext) {
    return this.prisma.documentRender.findMany({
      where: { tenantId: context.tenantId },
      include: this.documentRenderInclude(),
      orderBy: { createdAt: 'desc' },
    });
  }

  async getDocumentRender(context: TenantContext, renderId: string) {
    const render = await this.prisma.documentRender.findFirst({
      where: { id: renderId, tenantId: context.tenantId },
      include: this.documentRenderInclude(),
    });

    if (!render) {
      throw new NotFoundException('Document render not found for this tenant.');
    }

    return render;
  }

  async requestDocumentRender(context: TenantContext, dto: RequestDocumentRenderDto) {
    return this.prisma.$transaction(async (tx) => {
      await this.assertRenderableEntity(context, dto, tx);

      // Rendering is queued separately so API requests stay quick and workers can retry safely.
      const backgroundJob = await tx.backgroundJob.create({
        data: {
          tenantId: context.tenantId,
          jobType: BackgroundJobType.DOCUMENT_RENDER,
          createdByUserId: context.userId,
          payloadJson: {
            entityType: dto.entityType,
            entityId: dto.entityId,
          },
        },
      });

      const render = await tx.documentRender.create({
        data: {
          tenantId: context.tenantId,
          entityType: dto.entityType,
          entityId: dto.entityId,
          status: DocumentRenderStatus.QUEUED,
          jobId: backgroundJob.id,
        },
        include: this.documentRenderInclude(),
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'DOCUMENT_RENDER_REQUESTED',
          entityType: 'DocumentRender',
          entityId: render.id,
          metadata: {
            sourceEntityType: render.entityType,
            sourceEntityId: render.entityId,
            backgroundJobId: backgroundJob.id,
          },
        },
      });

      return render;
    });
  }

  private async assertRenderableEntity(
    context: TenantContext,
    dto: RequestDocumentRenderDto,
    tx: Prisma.TransactionClient,
  ) {
    const where = { id: dto.entityId, tenantId: context.tenantId };

    switch (dto.entityType) {
      case DocumentRenderEntityType.INVOICE: {
        const invoice = await tx.invoice.findFirst({ where });
        if (invoice) return;
        break;
      }
      case DocumentRenderEntityType.CREDIT_NOTE: {
        const creditNote = await tx.creditNote.findFirst({ where });
        if (creditNote) return;
        break;
      }
      case DocumentRenderEntityType.PURCHASE_ORDER: {
        const purchaseOrder = await tx.purchaseOrder.findFirst({ where });
        if (purchaseOrder) return;
        break;
      }
      case DocumentRenderEntityType.PURCHASE_RECEIPT: {
        const purchaseReceipt = await tx.purchaseReceipt.findFirst({ where });
        if (purchaseReceipt) return;
        break;
      }
      case DocumentRenderEntityType.DISPATCH: {
        const dispatch = await tx.dispatch.findFirst({ where });
        if (dispatch) return;
        break;
      }
      default:
        throw new BadRequestException('Unsupported document render entity type.');
    }

    throw new NotFoundException('Renderable source document not found for this tenant.');
  }

  private documentRenderInclude() {
    return {
      job: true,
      file: true,
    };
  }
}
