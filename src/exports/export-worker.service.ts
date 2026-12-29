import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  BackgroundJob,
  BackgroundJobStatus,
  BackgroundJobType,
  ExportJobStatus,
  ExportType,
  Prisma,
  StoredFileVisibility,
} from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { StorageService } from '../storage/storage.service';
import { WorkersService } from '../workers/workers.service';
import { TenantRecordsExportService } from './tenant-records-export.service';
import { assertAllLocations, membershipLocationAccess } from '../tenancy/location-access';

@Injectable()
export class ExportWorkerService implements OnModuleInit {
  private readonly exportExpiryDays = 7;
  // A large export may read for 5 minutes and still has to upload its file.
  private readonly interruptedAfterMs = 15 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly workers: WorkersService,
    private readonly storage: StorageService,
    private readonly tenantRecords: TenantRecordsExportService,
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

  /** If the server stops during an export, nothing else will finish it. */
  async failInterruptedExports() {
    const errorMessage = 'This export was interrupted. Please request it again.';
    const interrupted = await this.prisma.backgroundJob.findMany({
      where: {
        jobType: BackgroundJobType.EXPORT,
        status: BackgroundJobStatus.RUNNING,
        startedAt: { lt: new Date(Date.now() - this.interruptedAfterMs) },
      },
    });

    for (const job of interrupted) {
      await this.prisma.$transaction(async (tx) => {
        // It may have finished since we looked.
        const changed = await tx.backgroundJob.updateMany({
          where: { id: job.id, status: BackgroundJobStatus.RUNNING },
          data: { status: BackgroundJobStatus.FAILED, finishedAt: new Date(), errorMessage },
        });
        if (changed.count) await this.markExportJobFailed(job, errorMessage, tx);
      });
    }
  }

  private async materializeExport(job: BackgroundJob): Promise<Prisma.InputJsonObject> {
    if (!job.tenantId) {
      throw new Error('Export background job is missing tenant scope.');
    }

    const tenantId = job.tenantId;

    const actor = job.createdByUserId
      ? await this.prisma.membership.findFirst({
          where: {
            tenantId,
            userId: job.createdByUserId,
            status: 'ACTIVE',
            tenant: { status: 'ACTIVE' },
          },
          include: {
            roles: {
              include: { role: { include: { permissions: { include: { permission: true } } } } },
            },
          },
        })
      : null;
    if (
      !actor ||
      !actor.roles.some(
        ({ role }) =>
          role.tenantId === tenantId &&
          role.permissions.some(({ permission }) =>
            ['exports.manage', 'operations.data_export.manage'].includes(permission.key),
          ),
      )
    ) {
      throw new Error('Export requester no longer has permission to export tenant records.');
    }
    assertAllLocations({ tenantId, locationAccess: membershipLocationAccess(tenantId, actor) });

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
      const required =
        exportJob.exportType === ExportType.TENANT_EXPORT
          ? 'operations.data_export.manage'
          : 'exports.manage';
      if (
        !actor.roles.some(
          ({ role }) =>
            role.tenantId === tenantId &&
            role.permissions.some(({ permission }) => permission.key === required),
        )
      ) {
        throw new Error('Export requester no longer has the required export permission.');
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
    this.storage.assertPersistentStorageConfigured();
    const now = new Date();
    const expiresAt = this.addDays(now, this.exportExpiryDays);
    const isTenantRecords = exportJob.exportType === ExportType.TENANT_EXPORT;
    const filters = this.jsonObject(exportJob.filtersJson);
    if (
      isTenantRecords &&
      (filters.includeFiles === true ||
        (filters.scope &&
          typeof filters.scope === 'object' &&
          !Array.isArray(filters.scope) &&
          Object.keys(filters.scope).length > 0))
    ) {
      throw new Error(
        'This tenant export supports all business records only; file contents and custom scopes are not supported.',
      );
    }
    const records = isTenantRecords
      ? await this.tenantRecords.create(tenantId, exportJob.id, now)
      : null;
    const body = records
      ? records.createReadStream()
      : JSON.stringify(this.buildExportArtifact(job, exportJob, now, expiresAt), null, 2);
    const checksum =
      records?.checksum ??
      createHash('sha256')
        .update(body as string)
        .digest('hex');
    const storageKey = `tenants/${tenantId}/exports/${exportJob.id}.json`;
    const fileName = this.exportFileName(exportJob);
    const sizeBytes = records?.sizeBytes ?? Buffer.byteLength(body as string, 'utf8');

    let storageResult;
    try {
      storageResult = await this.storage.putObject({
        storageKey,
        body,
        contentLength: sizeBytes,
        mimeType: 'application/json',
        checksum,
      });
    } finally {
      if (records && typeof body !== 'string') {
        if (!body.closed) {
          await new Promise<void>((resolve) => {
            body.once('close', resolve);
            body.destroy();
          });
        }
        await records.dispose();
      }
    }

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
            artifactKind: isTenantRecords
              ? 'TENANT_BUSINESS_RECORDS'
              : 'EXPORT_ARTIFACT_PLACEHOLDER',
            counts: records?.counts ?? {},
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
        artifactKind: isTenantRecords ? 'TENANT_BUSINESS_RECORDS' : 'EXPORT_ARTIFACT_PLACEHOLDER',
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  private async markExportJobFailed(
    job: BackgroundJob,
    errorMessage: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    if (!job.tenantId) {
      return;
    }

    const tenantId = job.tenantId;

    await db.exportJob.updateMany({
      where: {
        jobId: job.id,
        tenantId,
        status: { in: [ExportJobStatus.QUEUED, ExportJobStatus.RUNNING] },
      },
      data: {
        status: ExportJobStatus.FAILED,
      },
    });

    await db.auditEvent.create({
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
