import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { BackgroundJob, DocumentRenderEntityType, Prisma } from '@prisma/client';
import * as PDFDocument from 'pdfkit';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { StorageService } from '../storage/storage.service';
import { WorkersService } from '../workers/workers.service';
import { currentPermissions, requirePermissions } from '../access/current-permissions';
import { documentPermission } from './document-access';
import { minorUnitForCurrency } from '../common/document-localization';

type DocumentLine = { description: string; quantity: string; totalMinor?: number };
export type PrintableDocument = {
  title: string;
  reference: string;
  workspace: string;
  party: string;
  status: string;
  date: Date;
  currency: string;
  subtotalMinor?: number;
  taxMinor?: number;
  totalMinor?: number;
  lines: DocumentLine[];
  footer?: string;
};

@Injectable()
export class DocumentRenderWorkerService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly logger = new Logger(DocumentRenderWorkerService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly workers: WorkersService,
  ) {}
  onModuleInit() {
    this.workers.registerHandler('DOCUMENT_RENDER', (job) => this.process(job));
    this.timer = setInterval(() => void this.drain(), 5000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private async drain() {
    if (this.running) return;
    this.running = true;
    try {
      // An interrupted render can be requested again. Do not replay a possibly active writer on another instance.
      await this.prisma.$transaction(async (tx) => {
        const stale = await tx.backgroundJob.findMany({
          where: {
            jobType: 'DOCUMENT_RENDER',
            status: 'RUNNING',
            startedAt: { lt: new Date(Date.now() - 300000) },
          },
        });
        for (const job of stale) {
          const changed = await tx.backgroundJob.updateMany({
            where: { id: job.id, status: 'RUNNING', startedAt: job.startedAt },
            data: {
              status: 'FAILED',
              finishedAt: new Date(),
              errorMessage: 'Document generation was interrupted. Please generate it again.',
            },
          });
          if (changed.count)
            await tx.documentRender.updateMany({
              where: { jobId: job.id, tenantId: job.tenantId ?? '', status: 'QUEUED' },
              data: {
                status: 'FAILED',
                errorMessage: 'Document generation was interrupted. Please generate it again.',
              },
            });
        }
      });
      for (let i = 0; i < 5; i++) {
        const result = await this.workers.runNextQueuedJob(['DOCUMENT_RENDER']);
        if (!result.processed) break;
      }
    } catch {
      this.logger.error('Document queue is temporarily unavailable.');
    } finally {
      this.running = false;
    }
  }
  async process(job: BackgroundJob): Promise<Prisma.InputJsonObject> {
    if (!job.tenantId) throw new Error('Document tenant is missing.');
    const tenantId = job.tenantId;
    try {
      const render = await this.prisma.documentRender.findFirst({
        where: { tenantId, jobId: job.id },
        include: { file: true },
      });
      if (!render) throw new Error('Document request is unavailable.');
      const member = await this.prisma.membership.findFirst({
        where: { tenantId, userId: job.createdByUserId ?? '', status: 'ACTIVE' },
      });
      const permissions = await currentPermissions(this.prisma, {
        tenantId,
        userId: job.createdByUserId ?? undefined,
        membershipId: member?.id,
      });
      requirePermissions(
        permissions,
        'documents.manage',
        'locations.all',
        documentPermission(render.entityType),
      );
      if (render.status === 'RENDERED' && render.file)
        return { fileId: render.file.id, persisted: true };
      if (render.status !== 'QUEUED') throw new Error('This document request is no longer queued.');
      this.storage.assertPersistentStorageConfigured();
      const document = await this.source(tenantId, render.entityType, render.entityId);
      const template = await this.prisma.documentTemplate.findFirst({
        where: { tenantId, documentType: render.entityType, status: 'ACTIVE', isDefault: true },
        orderBy: { updatedAt: 'desc' },
      });
      const content = template?.contentJson;
      if (content && typeof content === 'object' && !Array.isArray(content)) {
        if (typeof content.title === 'string' && content.title.trim())
          document.title = content.title.slice(0, 120);
        if (typeof content.footer === 'string') document.footer = content.footer.slice(0, 1000);
      }
      const localization =
        job.payloadJson && typeof job.payloadJson === 'object' && !Array.isArray(job.payloadJson)
          ? job.payloadJson.localization
          : null;
      const locale =
        localization &&
        typeof localization === 'object' &&
        !Array.isArray(localization) &&
        typeof localization.locale === 'string'
          ? localization.locale
          : 'en-US';
      const timezone =
        localization &&
        typeof localization === 'object' &&
        !Array.isArray(localization) &&
        typeof localization.timezone === 'string'
          ? localization.timezone
          : 'UTC';
      const body = await this.pdf(document, locale, timezone);
      const storageKey = `tenants/${tenantId}/documents/${render.id}.pdf`;
      const checksum = createHash('sha256').update(body).digest('hex');
      const saved = await this.storage.putObject({
        storageKey,
        body,
        contentLength: body.length,
        mimeType: 'application/pdf',
        checksum,
      });
      if (!saved.persisted) throw new Error('Document storage is not connected.');
      return await this.prisma.$transaction(async (tx) => {
        const file = await tx.storedFile.upsert({
          where: { storageKey },
          create: {
            tenantId,
            storageKey,
            fileName: `${document.reference.replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`,
            mimeType: 'application/pdf',
            sizeBytes: body.length,
            checksum,
            visibility: 'DOCUMENT',
            createdByUserId: job.createdByUserId,
          },
          update: { sizeBytes: body.length, checksum },
        });
        const updated = await tx.documentRender.updateMany({
          where: { id: render.id, tenantId, status: 'QUEUED' },
          data: { status: 'RENDERED', fileId: file.id, renderedAt: new Date(), errorMessage: null },
        });
        if (updated.count !== 1) throw new Error('The document request changed during generation.');
        await tx.auditEvent.create({
          data: {
            tenantId,
            userId: job.createdByUserId,
            action: 'DOCUMENT_RENDERED',
            entityType: 'DocumentRender',
            entityId: render.id,
            metadata: { fileId: file.id, templateId: template?.id ?? null },
          },
        });
        return { fileId: file.id, persisted: true };
      });
    } catch (error) {
      await this.prisma.documentRender.updateMany({
        where: { tenantId, jobId: job.id, status: 'QUEUED' },
        data: {
          status: 'FAILED',
          errorMessage:
            'We could not generate this document. Check file storage and your access, then request it again.',
        },
      });
      throw error;
    }
  }
  private async source(
    tenantId: string,
    type: DocumentRenderEntityType,
    id: string,
  ): Promise<PrintableDocument> {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const where = { id, tenantId };
    const base = { workspace: tenant.name, currency: tenant.baseCurrency };
    if (type === 'INVOICE' || type === 'CREDIT_NOTE') {
      const source =
        type === 'INVOICE'
          ? await this.prisma.invoice.findFirst({
              where,
              include: { customer: true, lines: { where: { tenantId } } },
            })
          : await this.prisma.creditNote.findFirst({
              where,
              include: { customer: true, lines: { where: { tenantId } } },
            });
      if (!source || source.customer.tenantId !== tenantId)
        throw new Error('Source document is unavailable.');
      return {
        ...base,
        title: type === 'INVOICE' ? 'Invoice' : 'Credit note',
        reference: source.reference,
        party: source.customer.name,
        status: source.status,
        date: 'invoiceDate' in source ? source.invoiceDate : source.creditNoteDate,
        currency: source.currencyCode,
        subtotalMinor: source.subtotalMinor,
        taxMinor: source.taxTotalMinor,
        totalMinor: source.grandTotalMinor,
        lines: source.lines.map((line) => ({
          description: line.descriptionSnapshot,
          quantity: line.quantity.toString(),
          totalMinor: line.lineSubtotalMinor,
        })),
      };
    }
    if (type === 'PURCHASE_ORDER') {
      const source = await this.prisma.purchaseOrder.findFirst({
        where,
        include: { supplier: true, lines: { where: { tenantId } } },
      });
      if (!source || source.supplier.tenantId !== tenantId)
        throw new Error('Source document is unavailable.');
      return {
        ...base,
        title: 'Purchase order',
        reference: source.reference,
        party: source.supplier.name,
        status: source.status,
        date: source.orderDate,
        currency: source.currencyCode,
        subtotalMinor: source.subtotalMinor,
        taxMinor: source.taxTotalMinor,
        totalMinor: source.grandTotalMinor,
        lines: source.lines.map((line) => ({
          description: line.descriptionSnapshot,
          quantity: line.orderedQty.toString(),
          totalMinor: line.lineSubtotalMinor,
        })),
      };
    }
    if (type === 'PURCHASE_RECEIPT') {
      const source = await this.prisma.purchaseReceipt.findFirst({
        where,
        include: {
          purchaseOrder: { include: { supplier: true } },
          lines: { where: { tenantId }, include: { product: true } },
        },
      });
      if (
        !source ||
        source.purchaseOrder.tenantId !== tenantId ||
        source.purchaseOrder.supplier.tenantId !== tenantId ||
        source.lines.some((l) => l.product.tenantId !== tenantId)
      )
        throw new Error('Source document is unavailable.');
      return {
        ...base,
        title: 'Goods received',
        reference: source.reference,
        party: source.purchaseOrder.supplier.name,
        status: source.status,
        date: source.receivedAt,
        lines: source.lines.map((line) => ({
          description: line.product.name,
          quantity: line.quantity.toString(),
        })),
      };
    }
    const source = await this.prisma.dispatch.findFirst({
      where,
      include: {
        salesOrder: { include: { customer: true } },
        lines: { where: { tenantId }, include: { product: true } },
      },
    });
    if (
      !source ||
      source.salesOrder.tenantId !== tenantId ||
      source.salesOrder.customer.tenantId !== tenantId ||
      source.lines.some((l) => l.product.tenantId !== tenantId)
    )
      throw new Error('Source document is unavailable.');
    return {
      ...base,
      title: 'Dispatch note',
      reference: source.reference,
      party: source.salesOrder.customer.name,
      status: source.status,
      date: source.postedAt,
      lines: source.lines.map((line) => ({
        description: line.product.name,
        quantity: line.quantity.toString(),
      })),
    };
  }
  pdf(source: PrintableDocument, locale = 'en-US', timezone = 'UTC'): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 48,
        info: { Title: `${source.title} ${source.reference}`, Author: source.workspace },
      });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      const money = (value: number) =>
        new Intl.NumberFormat(locale, { style: 'currency', currency: source.currency }).format(
          value / 10 ** minorUnitForCurrency(source.currency),
        );
      doc.fillColor('#075344').fontSize(13).text(source.workspace).moveDown();
      doc
        .fontSize(26)
        .text(source.title)
        .fillColor('#151c18')
        .fontSize(11)
        .text(source.reference)
        .moveDown();
      doc.text(
        `Date: ${new Intl.DateTimeFormat(locale, { timeZone: timezone }).format(source.date)}`,
      );
      doc
        .text(`Status: ${source.status.replaceAll('_', ' ').toLowerCase()}`)
        .text(`For: ${source.party}`)
        .moveDown();
      for (const line of source.lines) {
        if (doc.y > 700) doc.addPage();
        doc
          .font('Helvetica-Bold')
          .text(line.description, { width: 490 })
          .font('Helvetica')
          .text(
            `Quantity: ${line.quantity}${line.totalMinor === undefined ? '' : `     Amount: ${money(line.totalMinor)}`}`,
          )
          .moveDown(0.6);
      }
      if (doc.y > 640) doc.addPage();
      doc.moveDown();
      if (source.subtotalMinor !== undefined) doc.text(`Subtotal: ${money(source.subtotalMinor)}`);
      if (source.taxMinor !== undefined) doc.text(`Tax: ${money(source.taxMinor)}`);
      if (source.totalMinor !== undefined)
        doc
          .font('Helvetica-Bold')
          .fontSize(15)
          .text(`Total: ${money(source.totalMinor)}`);
      if (source.footer) doc.moveDown().font('Helvetica').fontSize(10).text(source.footer);
      doc.end();
    });
  }
}
