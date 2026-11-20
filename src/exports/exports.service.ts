import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BackgroundJobType, ExportJobStatus, ExportType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { paginatedResponse, paginationFromQuery } from '../common/pagination';
import { TenantContext } from '../tenancy/tenancy.service';
import { RequestExportDto } from './dto/request-export.dto';
import { ListExportJobsQueryDto } from './dto/list-export-jobs-query.dto';
import { currentPermissions, requirePermissions } from '../access/current-permissions';

@Injectable()
export class ExportsService {
  constructor(private readonly prisma: PrismaService) {}

  async listExportJobs(
    context: TenantContext,
    query: ListExportJobsQueryDto,
    exportType?: ExportType,
  ) {
    const where = { tenantId: context.tenantId, ...(exportType ? { exportType } : {}) };
    const pagination = paginationFromQuery({ page: query.page, pageSize: query.pageSize ?? 20 });
    const [items, total] = await this.prisma.$transaction([
      this.prisma.exportJob.findMany({
        where,
        include: this.exportJobInclude(),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.exportJob.count({ where }),
    ]);
    return paginatedResponse(items, pagination, total);
  }

  async getExportJob(context: TenantContext, exportJobId: string) {
    const exportJob = await this.prisma.exportJob.findFirst({
      where: { id: exportJobId, tenantId: context.tenantId },
      include: this.exportJobInclude(),
    });

    if (!exportJob) {
      throw new NotFoundException('Export job not found for this tenant.');
    }

    return exportJob;
  }

  async requestExport(context: TenantContext, dto: RequestExportDto) {
    if (dto.exportType === ExportType.TENANT_EXPORT) {
      requirePermissions(
        await currentPermissions(this.prisma, context),
        'operations.data_export.manage',
        'locations.all',
      );
    }
    if (dto.subject.trim().length === 0) {
      throw new BadRequestException('Export subject is required.');
    }

    const subject = dto.subject.trim();
    const filtersJson = this.sanitizeFilters(dto.filters);

    return this.prisma.$transaction(async (tx) => {
      // Report and record exports remain manifests until their generators are implemented.
      const backgroundJob = await tx.backgroundJob.create({
        data: {
          tenantId: context.tenantId,
          jobType: BackgroundJobType.EXPORT,
          createdByUserId: context.userId,
          payloadJson: {
            exportType: dto.exportType,
            subject,
            filters: filtersJson ?? {},
          },
        },
      });

      const exportJob = await tx.exportJob.create({
        data: {
          tenantId: context.tenantId,
          exportType: dto.exportType,
          subject,
          filtersJson,
          status: ExportJobStatus.QUEUED,
          jobId: backgroundJob.id,
        },
        include: this.exportJobInclude(),
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'EXPORT_JOB_REQUESTED',
          entityType: 'ExportJob',
          entityId: exportJob.id,
          metadata: {
            exportType: exportJob.exportType,
            subject: exportJob.subject,
            backgroundJobId: backgroundJob.id,
          },
        },
      });

      return exportJob;
    });
  }

  private sanitizeFilters(filters?: Record<string, unknown>): Prisma.InputJsonValue | undefined {
    if (!filters) {
      return undefined;
    }

    return JSON.parse(JSON.stringify(filters)) as Prisma.InputJsonValue;
  }

  private exportJobInclude() {
    return {
      job: true,
      file: true,
    };
  }
}
