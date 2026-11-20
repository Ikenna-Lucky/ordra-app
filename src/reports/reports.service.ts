import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BackgroundJobType,
  Prisma,
  ReportSnapshotStatus,
  SavedReportStatus,
  SavedReportKey,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateSavedReportDto } from './dto/create-saved-report.dto';
import { RequestReportSnapshotDto } from './dto/request-report-snapshot.dto';
import { UpdateSavedReportDto } from './dto/update-saved-report.dto';
import { visibleReportWhere } from './report-access';
import { currentPermissions, requirePermissions } from '../access/current-permissions';
import { reportPermissions } from './report-permissions';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  listSavedReports(context: TenantContext) {
    return this.prisma.savedReport.findMany({
      where: {
        AND: visibleReportWhere(context),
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
        AND: visibleReportWhere(context),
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
    if (!context.userId) throw new ForbiddenException('A report owner is required.');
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
      const existing = await this.findActiveSavedReport(context, savedReportId, tx, true);
      const nextName = dto.name === undefined ? existing.name : this.cleanName(dto.name);

      await this.assertUniqueActiveName(context, nextName, existing.id, tx);

      const savedReport = await tx.savedReport.update({
        where: {
          id: existing.id,
          tenantId: context.tenantId,
          createdByUserId: context.userId,
          status: 'ACTIVE',
        },
        data: {
          name: nextName,
          reportKey: dto.reportKey ?? existing.reportKey,
          ...(dto.filters === undefined ? {} : { filtersJson: this.sanitizeFilters(dto.filters) }),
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
      const existing = await this.findActiveSavedReport(context, savedReportId, tx, true);
      const savedReport = await tx.savedReport.update({
        where: {
          id: existing.id,
          tenantId: context.tenantId,
          createdByUserId: context.userId,
          status: 'ACTIVE',
        },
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

  async listReportSnapshots(context: TenantContext, savedReportId: string) {
    await this.getSavedReport(context, savedReportId);
    const permissions = await currentPermissions(this.prisma, context);
    requirePermissions(permissions, 'reports.read', 'locations.all');
    return this.prisma.reportSnapshot.findMany({
      where: {
        tenantId: context.tenantId,
        savedReportId,
        reportKey: {
          in: Object.values(SavedReportKey).filter((key) =>
            reportPermissions(key).every((permission) => permissions.has(permission)),
          ),
        },
        savedReport: {
          ...visibleReportWhere(context),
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
        savedReport: visibleReportWhere(context),
      },
      include: this.reportSnapshotInclude(),
    });

    if (!snapshot) {
      throw new NotFoundException('Report snapshot not found for this tenant.');
    }
    requirePermissions(
      await currentPermissions(this.prisma, context),
      'reports.read',
      'locations.all',
      ...reportPermissions(snapshot.reportKey),
    );

    return snapshot;
  }

  async requestReportSnapshot(
    context: TenantContext,
    savedReportId: string,
    dto: RequestReportSnapshotDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const savedReport = await this.findActiveSavedReport(context, savedReportId, tx);
      requirePermissions(
        await currentPermissions(tx, context),
        'reports.manage',
        'locations.all',
        ...reportPermissions(savedReport.reportKey),
      );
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
    ownerOnly = false,
  ) {
    const savedReport = await tx.savedReport.findFirst({
      where: {
        id: savedReportId,
        tenantId: context.tenantId,
        status: SavedReportStatus.ACTIVE,
        AND: visibleReportWhere(context),
        ...(ownerOnly ? { createdByUserId: context.userId ?? '' } : {}),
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
        createdByUserId: context.userId ?? '',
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
