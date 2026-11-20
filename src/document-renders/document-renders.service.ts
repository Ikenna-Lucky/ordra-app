import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  BackgroundJobType,
  DocumentTemplateStatus,
  DocumentRenderEntityType,
  DocumentRenderStatus,
  Prisma,
} from '@prisma/client';
import { documentLocalizationSnapshot } from '../common/document-localization';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateDocumentTemplateDto } from './dto/create-document-template.dto';
import { RequestDocumentRenderDto } from './dto/request-document-render.dto';
import { UpdateDocumentTemplateDto } from './dto/update-document-template.dto';
import { currentPermissions, requirePermissions } from '../access/current-permissions';
import { documentPermission } from './document-access';

@Injectable()
export class DocumentRendersService {
  constructor(private readonly prisma: PrismaService) {}

  async listDocumentRenders(context: TenantContext) {
    const permissions = await currentPermissions(this.prisma, context);
    requirePermissions(permissions, 'documents.manage', 'locations.all');
    return this.prisma.documentRender.findMany({
      where: {
        tenantId: context.tenantId,
        entityType: {
          in: Object.values(DocumentRenderEntityType).filter((type) =>
            permissions.has(documentPermission(type)),
          ),
        },
      },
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

    const permissions = await currentPermissions(this.prisma, context);
    requirePermissions(
      permissions,
      'documents.manage',
      'locations.all',
      documentPermission(render.entityType),
    );

    return render;
  }

  async requestDocumentRender(context: TenantContext, dto: RequestDocumentRenderDto) {
    return this.prisma.$transaction(async (tx) => {
      const permissions = await currentPermissions(tx, context);
      requirePermissions(
        permissions,
        'documents.manage',
        'locations.all',
        documentPermission(dto.entityType),
      );
      await this.assertRenderableEntity(context, dto, tx);
      const localization = await this.tenantDocumentLocalization(context, tx);

      // Rendering is queued separately so API requests stay quick and workers can retry safely.
      const backgroundJob = await tx.backgroundJob.create({
        data: {
          tenantId: context.tenantId,
          jobType: BackgroundJobType.DOCUMENT_RENDER,
          createdByUserId: context.userId,
          payloadJson: {
            entityType: dto.entityType,
            entityId: dto.entityId,
            localization,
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
            localization: {
              locale: localization.locale,
              timezone: localization.timezone,
              currencyCode: localization.currency.code,
              taxLabel: localization.taxLabel,
            },
          },
        },
      });

      return render;
    });
  }

  listDocumentTemplates(context: TenantContext) {
    return this.prisma.documentTemplate.findMany({
      where: {
        tenantId: context.tenantId,
        status: DocumentTemplateStatus.ACTIVE,
      },
      include: this.documentTemplateInclude(),
      orderBy: [{ documentType: 'asc' }, { isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async createDocumentTemplate(context: TenantContext, dto: CreateDocumentTemplateDto) {
    const name = this.cleanTemplateName(dto.name);
    const version = dto.version ?? 1;
    const contentJson = this.sanitizeTemplateContent(dto.content);

    return this.prisma.$transaction(async (tx) => {
      await this.assertUniqueActiveTemplateVersion(context, name, version, undefined, tx);

      if (dto.isDefault) {
        await this.clearDefaultTemplate(context, dto.documentType, undefined, tx);
      }

      // Templates store layout intent only; render workers later resolve files and PDF output.
      const template = await tx.documentTemplate.create({
        data: {
          tenantId: context.tenantId,
          documentType: dto.documentType,
          name,
          version,
          isDefault: dto.isDefault ?? false,
          contentJson,
          createdByUserId: context.userId,
        },
        include: this.documentTemplateInclude(),
      });

      await this.recordDocumentAudit(tx, context, template.id, 'DOCUMENT_TEMPLATE_CREATED', {
        documentType: template.documentType,
        name: template.name,
        version: template.version,
        isDefault: template.isDefault,
      });

      return template;
    });
  }

  async updateDocumentTemplate(
    context: TenantContext,
    templateId: string,
    dto: UpdateDocumentTemplateDto,
  ) {
    if (
      dto.documentType === undefined &&
      dto.name === undefined &&
      dto.version === undefined &&
      dto.isDefault === undefined &&
      dto.content === undefined
    ) {
      throw new BadRequestException('At least one document template field must be provided.');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await this.findActiveDocumentTemplate(context, templateId, tx);
      const nextName = dto.name === undefined ? existing.name : this.cleanTemplateName(dto.name);
      const nextVersion = dto.version ?? existing.version;
      const nextDocumentType = dto.documentType ?? existing.documentType;

      await this.assertUniqueActiveTemplateVersion(context, nextName, nextVersion, existing.id, tx);

      if (dto.isDefault === true || (existing.isDefault && dto.documentType)) {
        await this.clearDefaultTemplate(context, nextDocumentType, existing.id, tx);
      }

      const template = await tx.documentTemplate.update({
        where: { id: existing.id },
        data: {
          documentType: nextDocumentType,
          name: nextName,
          version: nextVersion,
          ...(dto.isDefault === undefined ? {} : { isDefault: dto.isDefault }),
          ...(dto.content === undefined
            ? {}
            : { contentJson: this.sanitizeTemplateContent(dto.content) }),
        },
        include: this.documentTemplateInclude(),
      });

      await this.recordDocumentAudit(tx, context, template.id, 'DOCUMENT_TEMPLATE_UPDATED', {
        documentType: template.documentType,
        name: template.name,
        version: template.version,
        isDefault: template.isDefault,
      });

      return template;
    });
  }

  async archiveDocumentTemplate(context: TenantContext, templateId: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await this.findActiveDocumentTemplate(context, templateId, tx);
      const template = await tx.documentTemplate.update({
        where: { id: existing.id },
        data: {
          status: DocumentTemplateStatus.ARCHIVED,
          isDefault: false,
          archivedAt: new Date(),
        },
        include: this.documentTemplateInclude(),
      });

      await this.recordDocumentAudit(tx, context, template.id, 'DOCUMENT_TEMPLATE_ARCHIVED', {
        documentType: template.documentType,
        name: template.name,
        version: template.version,
      });

      return template;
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

  private async tenantDocumentLocalization(context: TenantContext, tx: Prisma.TransactionClient) {
    const settings = await tx.tenantMarketSettings.findUnique({
      where: { tenantId: context.tenantId },
      select: {
        countryCode: true,
        baseCurrency: true,
        timezone: true,
        locale: true,
        taxLabel: true,
        invoiceComplianceJson: true,
      },
    });

    if (settings) {
      return documentLocalizationSnapshot(settings);
    }

    const tenant = await tx.tenant.findUnique({
      where: { id: context.tenantId },
      select: {
        countryCode: true,
        baseCurrency: true,
      },
    });

    return documentLocalizationSnapshot({
      countryCode: tenant?.countryCode ?? 'NG',
      baseCurrency: tenant?.baseCurrency ?? 'NGN',
      timezone: 'Africa/Lagos',
      locale: 'en-NG',
    });
  }

  private async findActiveDocumentTemplate(
    context: TenantContext,
    templateId: string,
    tx: Prisma.TransactionClient,
  ) {
    const template = await tx.documentTemplate.findFirst({
      where: {
        id: templateId,
        tenantId: context.tenantId,
        status: DocumentTemplateStatus.ACTIVE,
      },
    });

    if (!template) {
      throw new NotFoundException('Document template not found for this tenant.');
    }

    return template;
  }

  private async assertUniqueActiveTemplateVersion(
    context: TenantContext,
    name: string,
    version: number,
    excludingTemplateId: string | undefined,
    tx: Prisma.TransactionClient,
  ) {
    const duplicate = await tx.documentTemplate.findFirst({
      where: {
        tenantId: context.tenantId,
        name,
        version,
        status: DocumentTemplateStatus.ACTIVE,
        ...(excludingTemplateId ? { id: { not: excludingTemplateId } } : {}),
      },
    });

    if (duplicate) {
      throw new BadRequestException(
        'An active document template with this name and version exists.',
      );
    }
  }

  private async clearDefaultTemplate(
    context: TenantContext,
    documentType: DocumentRenderEntityType,
    excludingTemplateId: string | undefined,
    tx: Prisma.TransactionClient,
  ) {
    await tx.documentTemplate.updateMany({
      where: {
        tenantId: context.tenantId,
        documentType,
        status: DocumentTemplateStatus.ACTIVE,
        isDefault: true,
        ...(excludingTemplateId ? { id: { not: excludingTemplateId } } : {}),
      },
      data: { isDefault: false },
    });
  }

  private cleanTemplateName(name: string) {
    const cleaned = name.trim();
    if (cleaned.length === 0) {
      throw new BadRequestException('Document template name is required.');
    }

    return cleaned;
  }

  private sanitizeTemplateContent(content?: Record<string, unknown>): Prisma.InputJsonValue {
    if (!content) {
      return {};
    }

    return JSON.parse(JSON.stringify(content)) as Prisma.InputJsonValue;
  }

  private documentTemplateInclude() {
    return {
      createdByUser: { select: { id: true, email: true, displayName: true } },
    };
  }

  private async recordDocumentAudit(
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
        entityType: 'DocumentTemplate',
        entityId,
        metadata,
      },
    });
  }
}
