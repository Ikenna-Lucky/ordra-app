import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  BackgroundJob,
  BackgroundJobType,
  ExportJobStatus,
  Prisma,
  StoredFileVisibility,
} from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { StorageService } from '../storage/storage.service';
import { WorkersService } from '../workers/workers.service';

@Injectable()
export class ExportWorkerService implements OnModuleInit {
  private readonly exportExpiryDays = 7;

  constructor(
    private readonly prisma: PrismaService,
    private readonly workers: WorkersService,
    private readonly storage: StorageService,
  ) {}

  onModuleInit() {
    this.workers.registerHandler(BackgroundJobType.EXPORT, (job) => this.processExportJob(job));
  }

  async processExportJob(job: BackgroundJob): Promise<Prisma.InputJsonObject> {
    try {
      return await this.materializeExport(job);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown export worker failure.';
      await this.markExportJobFailed(job, message);
      throw error;
    }
  }

  private async materializeExport(job: BackgroundJob): Promise<Prisma.InputJsonObject> {
    if (!job.tenantId) {
      throw new Error('Export background job is missing tenant scope.');
    }

    const tenantId = job.tenantId;

    const claim = await this.prisma.$transaction(async (tx) => {
      const exportJob: Prisma.ExportJobGetPayload<{ include: { file: true } }> | null =
        await tx.exportJob.findFirst({
          where: {
            jobId: job.id,
            tenantId,
          },
          include: {
            file: true,
          },
        });

      if (!exportJob) {
        throw new Error('Export job not found for claimed background job.');
      }

      if (exportJob.status === ExportJobStatus.COMPLETED && exportJob.file) {
        return {
          completed: true as const,
          result: {
            exportJobId: exportJob.id,
            fileId: exportJob.file.id,
            storageKey: exportJob.file.storageKey,
            reusedExistingFile: true,
          },
        };
      }

      if (
        exportJob.status !== ExportJobStatus.QUEUED &&
        exportJob.status !== ExportJobStatus.RUNNING
      ) {
        throw new Error(`Export job ${exportJob.id} cannot be processed from ${exportJob.status}.`);
      }

      await tx.exportJob.update({
        where: { id: exportJob.id },
        data: { status: ExportJobStatus.RUNNING },
      });

      return {
        completed: false as const,
        exportJob,
      };
    });

    if (claim.completed) {
      return claim.result;
    }

    const exportJob = claim.exportJob;
    const now = new Date();
    const expiresAt = this.addDays(now, this.exportExpiryDays);
    const artifact = this.buildExportArtifact(job, exportJob, now, expiresAt);
    const body = JSON.stringify(artifact, null, 2);
    const checksum = createHash('sha256').update(body).digest('hex');
    const storageKey = `tenants/${tenantId}/exports/${exportJob.id}.json`;
    const fileName = this.exportFileName(exportJob);
    const sizeBytes = Buffer.byteLength(body, 'utf8');

    const storageResult = await this.storage.putObject({
      storageKey,
      body,
      mimeType: 'application/json',
      checksum,
    });

    if (!storageResult.persisted) {
      throw new Error('Export storage is not configured. The export file was not saved.');
    }

    return this.prisma.$transaction(async (tx) => {
      const storedFile = await tx.storedFile.upsert({
        where: { storageKey },
        create: {
          tenantId,
          storageKey,
          fileName,
          mimeType: 'application/json',
          sizeBytes,
          checksum,
          visibility: StoredFileVisibility.EXPORT,
          createdByUserId: job.createdByUserId,
        },
        update: {
          fileName,
          mimeType: 'application/json',
          sizeBytes,
          checksum,
          visibility: StoredFileVisibility.EXPORT,
          createdByUserId: job.createdByUserId,
        },
      });

      await tx.exportJob.update({
        where: { id: exportJob.id },
        data: {
          status: ExportJobStatus.COMPLETED,
          fileId: storedFile.id,
          expiresAt,
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId,
          userId: job.createdByUserId,
          action: 'EXPORT_JOB_MATERIALIZED',
          entityType: 'ExportJob',
          entityId: exportJob.id,
          metadata: {
            backgroundJobId: job.id,
            fileId: storedFile.id,
            storageKey,
            sizeBytes,
            checksum,
            storageProvider: storageResult.provider,
            expiresAt: expiresAt.toISOString(),
          },
        },
      });

      return {
        exportJobId: exportJob.id,
        fileId: storedFile.id,
        storageKey,
        sizeBytes,
        checksum,
        storageProvider: storageResult.provider,
        persisted: storageResult.persisted,
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  private async markExportJobFailed(job: BackgroundJob, errorMessage: string) {
    if (!job.tenantId) {
      return;
    }

    const tenantId = job.tenantId;

    await this.prisma.exportJob.updateMany({
      where: {
        jobId: job.id,
        tenantId,
        status: { in: [ExportJobStatus.QUEUED, ExportJobStatus.RUNNING] },
      },
      data: {
        status: ExportJobStatus.FAILED,
      },
    });

    await this.prisma.auditEvent.create({
      data: {
        tenantId,
        userId: job.createdByUserId,
        action: 'EXPORT_JOB_FAILED',
        entityType: 'BackgroundJob',
        entityId: job.id,
        metadata: {
          errorMessage,
        },
      },
    });
  }

  private buildExportArtifact(
    job: BackgroundJob,
    exportJob: {
      id: string;
      tenantId: string;
      exportType: string;
      subject: string;
      filtersJson: Prisma.JsonValue | null;
    },
    generatedAt: Date,
    expiresAt: Date,
  ): Prisma.InputJsonObject {
    return {
      kind: 'EXPORT_ARTIFACT_PLACEHOLDER',
      tenantId: job.tenantId,
      exportJobId: exportJob.id,
      backgroundJobId: job.id,
      exportType: exportJob.exportType,
      subject: exportJob.subject,
      filters: this.jsonObject(exportJob.filtersJson),
      generatedAt: generatedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      storageStatus: 'METADATA_ONLY',
      note: 'This artifact contains job metadata only. It does not contain tenant records or stored file contents.',
    };
  }

  private exportFileName(exportJob: { id: string; exportType: string }) {
    return `${exportJob.exportType.toLowerCase().replaceAll('_', '-')}-${exportJob.id}.json`;
  }

  private jsonObject(value: Prisma.JsonValue | null): Prisma.InputJsonObject {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }

    return value;
  }

  private addDays(date: Date, days: number) {
    return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
  }
}
