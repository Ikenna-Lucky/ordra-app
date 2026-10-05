import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BackgroundJobType, ExportJobStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { RequestExportDto } from './dto/request-export.dto';

@Injectable()
export class ExportsService {
  constructor(private readonly prisma: PrismaService) {}

  listExportJobs(context: TenantContext) {
    return this.prisma.exportJob.findMany({
      where: { tenantId: context.tenantId },
      include: this.exportJobInclude(),
      orderBy: { createdAt: 'desc' },
    });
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
    if (dto.subject.trim().length === 0) {
      throw new BadRequestException('Export subject is required.');
    }

    const subject = dto.subject.trim();
    const filtersJson = this.sanitizeFilters(dto.filters);

    return this.prisma.$transaction(async (tx) => {
      // Export records are queued now; a worker will later render files and attach StoredFile metadata.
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
