import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BackgroundJobType, Prisma, ReportSnapshotStatus, SavedReportStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateSavedReportDto } from './dto/create-saved-report.dto';
import { RequestReportSnapshotDto } from './dto/request-report-snapshot.dto';
import { UpdateSavedReportDto } from './dto/update-saved-report.dto';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  listSavedReports(context: TenantContext) {
    return this.prisma.savedReport.findMany({
      where: {
        tenantId: context.tenantId,
        status: SavedReportStatus.ACTIVE,
      },
      include: this.savedReportInclude(),
      orderBy: [{ reportKey: 'asc' }, { name: 'asc' }],
    });
  }

  async getSavedReport(context: TenantContext, savedReportId: string) {
    const savedReport = await this.prisma.savedReport.findFirst({
      where: {
        id: savedReportId,
        tenantId: context.tenantId,
      },
      include: this.savedReportInclude(),
    });

    if (!savedReport || savedReport.status === SavedReportStatus.ARCHIVED) {
      throw new NotFoundException('Saved report not found for this tenant.');
    }

    return savedReport;
  }

  async createSavedReport(context: TenantContext, dto: CreateSavedReportDto) {
    const name = this.cleanName(dto.name);
    const filtersJson = this.sanitizeFilters(dto.filters);

    return this.prisma.$transaction(async (tx) => {
      await this.assertUniqueActiveName(context, name, undefined, tx);

      // A saved report stores reusable report intent; generated snapshots and exports stay separate.
      const savedReport = await tx.savedReport.create({
        data: {
          tenantId: context.tenantId,
          name,
          reportKey: dto.reportKey,
          filtersJson,
          isShared: dto.isShared ?? false,
          createdByUserId: context.userId,
        },
        include: this.savedReportInclude(),
      });

      await this.recordSavedReportAudit(tx, context, savedReport.id, 'SAVED_REPORT_CREATED', {
        name: savedReport.name,
        reportKey: savedReport.reportKey,
        isShared: savedReport.isShared,
      });

      return savedReport;
    });
  }

  async updateSavedReport(
    context: TenantContext,
    savedReportId: string,
    dto: UpdateSavedReportDto,
  ) {
    if (
      dto.name === undefined &&
      dto.reportKey === undefined &&
      dto.filters === undefined &&
      dto.isShared === undefined
    ) {
      throw new BadRequestException('At least one saved report field must be provided.');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await this.findActiveSavedReport(context, savedReportId, tx);
      const nextName = dto.name === undefined ? existing.name : this.cleanName(dto.name);

      await this.assertUniqueActiveName(context, nextName, existing.id, tx);

      const savedReport = await tx.savedReport.update({
        where: { id: existing.id },
        data: {
          name: nextName,
          reportKey: dto.reportKey ?? existing.reportKey,
          ...(dto.filters === undefined
            ? {}
            : { filtersJson: this.sanitizeFilters(dto.filters) }),
          ...(dto.isShared === undefined ? {} : { isShared: dto.isShared }),
        },
        include: this.savedReportInclude(),
      });

      await this.recordSavedReportAudit(tx, context, savedReport.id, 'SAVED_REPORT_UPDATED', {
        name: savedReport.name,
        reportKey: savedReport.reportKey,
        isShared: savedReport.isShared,
      });

      return savedReport;
    });
  }

  async archiveSavedReport(context: TenantContext, savedReportId: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await this.findActiveSavedReport(context, savedReportId, tx);
      const savedReport = await tx.savedReport.update({
        where: { id: existing.id },
        data: {
          status: SavedReportStatus.ARCHIVED,
          archivedAt: new Date(),
        },
        include: this.savedReportInclude(),
      });

      await this.recordSavedReportAudit(tx, context, savedReport.id, 'SAVED_REPORT_ARCHIVED', {
        name: savedReport.name,
        reportKey: savedReport.reportKey,
      });

      return savedReport;
    });
  }

  listReportSnapshots(context: TenantContext, savedReportId: string) {
    return this.prisma.reportSnapshot.findMany({
      where: {
        tenantId: context.tenantId,
        savedReportId,
        savedReport: {
          tenantId: context.tenantId,
        },
      },
      include: this.reportSnapshotInclude(),
      orderBy: { createdAt: 'desc' },
    });
  }

  async getReportSnapshot(context: TenantContext, snapshotId: string) {
    const snapshot = await this.prisma.reportSnapshot.findFirst({
      where: {
        id: snapshotId,
        tenantId: context.tenantId,
      },
      include: this.reportSnapshotInclude(),
    });

    if (!snapshot) {
      throw new NotFoundException('Report snapshot not found for this tenant.');
    }

    return snapshot;
  }

  async requestReportSnapshot(
    context: TenantContext,
    savedReportId: string,
    dto: RequestReportSnapshotDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const savedReport = await this.findActiveSavedReport(context, savedReportId, tx);
      const filtersJson =
        dto.filters === undefined
          ? (savedReport.filtersJson as Prisma.InputJsonValue)
          : this.sanitizeFilters(dto.filters);

      // Snapshot requests freeze report inputs now; a worker later renders data/files from this record.
      const backgroundJob = await tx.backgroundJob.create({
        data: {
          tenantId: context.tenantId,
          jobType: BackgroundJobType.REPORT,
          createdByUserId: context.userId,
          payloadJson: {
            savedReportId: savedReport.id,
            reportKey: savedReport.reportKey,
            filters: filtersJson,
          },
        },
      });

      const snapshot = await tx.reportSnapshot.create({
        data: {
          tenantId: context.tenantId,
          savedReportId: savedReport.id,
          reportKey: savedReport.reportKey,
          filtersJson,
          status: ReportSnapshotStatus.QUEUED,
          jobId: backgroundJob.id,
          requestedByUserId: context.userId,
        },
        include: this.reportSnapshotInclude(),
      });

      await this.recordSavedReportAudit(tx, context, snapshot.id, 'REPORT_SNAPSHOT_REQUESTED', {
        savedReportId: savedReport.id,
        reportKey: savedReport.reportKey,
        backgroundJobId: backgroundJob.id,
      });

      return snapshot;
    });
  }

  private async findActiveSavedReport(
    context: TenantContext,
    savedReportId: string,
    tx: Prisma.TransactionClient,
  ) {
    const savedReport = await tx.savedReport.findFirst({
      where: {
        id: savedReportId,
        tenantId: context.tenantId,
        status: SavedReportStatus.ACTIVE,
      },
    });

    if (!savedReport) {
      throw new NotFoundException('Saved report not found for this tenant.');
    }

    return savedReport;
  }

  private async assertUniqueActiveName(
    context: TenantContext,
    name: string,
    excludingSavedReportId: string | undefined,
    tx: Prisma.TransactionClient,
  ) {
    const duplicate = await tx.savedReport.findFirst({
      where: {
        tenantId: context.tenantId,
        name,
        status: SavedReportStatus.ACTIVE,
        ...(excludingSavedReportId ? { id: { not: excludingSavedReportId } } : {}),
      },
    });

    if (duplicate) {
      throw new BadRequestException('An active saved report with this name already exists.');
    }
  }

  private cleanName(name: string) {
    const cleaned = name.trim();
    if (cleaned.length === 0) {
      throw new BadRequestException('Saved report name is required.');
    }

    return cleaned;
  }

  private sanitizeFilters(filters?: Record<string, unknown>): Prisma.InputJsonValue {
    if (!filters) {
      return {};
    }

    return JSON.parse(JSON.stringify(filters)) as Prisma.InputJsonValue;
  }

  private savedReportInclude() {
    return {
      createdByUser: { select: { id: true, email: true, displayName: true } },
    };
  }

  private reportSnapshotInclude() {
    return {
      savedReport: true,
      job: true,
      file: true,
      requestedByUser: { select: { id: true, email: true, displayName: true } },
    };
  }

  private async recordSavedReportAudit(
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
        entityType: 'SavedReport',
        entityId,
        metadata,
      },
    });
  }
}
