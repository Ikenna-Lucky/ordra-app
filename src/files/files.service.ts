import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StoredFileVisibility } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { StorageService } from '../storage/storage.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { currentPermissions, requirePermissions } from '../access/current-permissions';
import { visibleReportWhere } from '../reports/report-access';
import { documentPermission } from '../document-renders/document-access';
import { reportPermissions } from '../reports/report-permissions';

@Injectable()
export class FilesService {
  private readonly downloadUrlTtlMinutes = 5;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async createDownloadUrl(context: TenantContext, fileId: string) {
    const file = await this.prisma.storedFile.findFirst({
      where: {
        id: fileId,
        tenantId: context.tenantId,
      },
      include: {
        exportJobs: {
          select: {
            id: true,
            tenantId: true,
            status: true,
            expiresAt: true,
            exportType: true,
            job: { select: { resultJson: true } },
          },
        },
        documentRenders: true,
        reportSnapshots: { include: { savedReport: true } },
      },
    });

    if (!file) {
      throw new NotFoundException('Stored file not found for this tenant.');
    }

    this.assertFileIsDownloadable(file);

    const permissions = await currentPermissions(this.prisma, context);
    requirePermissions(permissions, 'files.read', 'locations.all');
    if (
      file.visibility === StoredFileVisibility.PRIVATE &&
      file.createdByUserId !== context.userId
    ) {
      throw new NotFoundException('Stored file not found for this tenant.');
    }
    for (const exported of file.exportJobs) {
      if (exported.tenantId !== context.tenantId) throw new NotFoundException('Export not found.');
      if (
        exported.status !== 'COMPLETED' ||
        !this.persistedExportArtifact(exported.job.resultJson) ||
        (exported.expiresAt && exported.expiresAt <= new Date())
      ) {
        throw new BadRequestException('Export file is unavailable or has expired.');
      }
      requirePermissions(
        permissions,
        exported.exportType === 'TENANT_EXPORT'
          ? 'operations.data_export.manage'
          : 'exports.manage',
      );
    }
    if (file.visibility === StoredFileVisibility.EXPORT && !file.exportJobs.length) {
      throw new ForbiddenException('An authorized export source is required.');
    }
    for (const render of file.documentRenders) {
      if (render.tenantId !== context.tenantId || render.status !== 'RENDERED') {
        throw new NotFoundException('Document file not found.');
      }
      requirePermissions(permissions, 'documents.manage', documentPermission(render.entityType));
    }
    if (file.visibility === StoredFileVisibility.DOCUMENT && !file.documentRenders.length) {
      throw new ForbiddenException('An authorized document source is required.');
    }
    for (const snapshot of file.reportSnapshots) {
      requirePermissions(permissions, 'reports.read', ...reportPermissions(snapshot.reportKey));
      const report = await this.prisma.savedReport.findFirst({
        where: {
          id: snapshot.savedReportId,
          ...visibleReportWhere(context),
        },
      });
      if (
        !report ||
        snapshot.tenantId !== context.tenantId ||
        snapshot.status !== 'COMPLETED' ||
        (snapshot.expiresAt && snapshot.expiresAt <= new Date())
      ) {
        throw new NotFoundException('Report file not found.');
      }
    }

    const expiresAt = new Date(
      Math.min(
        this.addMinutes(new Date(), this.downloadUrlTtlMinutes).getTime(),
        ...file.exportJobs.flatMap((item) => (item.expiresAt ? [item.expiresAt.getTime()] : [])),
        ...file.reportSnapshots.flatMap((item) =>
          item.expiresAt ? [item.expiresAt.getTime()] : [],
        ),
      ),
    );
    const download = await this.storage.createDownloadUrl({
      storageKey: file.storageKey,
      fileName: file.fileName,
      mimeType: file.mimeType,
      expiresAt,
    });

    await this.prisma.auditEvent.create({
      data: {
        tenantId: context.tenantId,
        userId: context.userId,
        action: 'STORED_FILE_DOWNLOAD_URL_REQUESTED',
        entityType: 'StoredFile',
        entityId: file.id,
        metadata: {
          storageKey: file.storageKey,
          visibility: file.visibility,
          expiresAt: expiresAt.toISOString(),
        },
      },
    });

    return {
      fileId: file.id,
      fileName: file.fileName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      checksum: file.checksum,
      visibility: file.visibility,
      downloadUrl: download.downloadUrl,
      expiresAt: expiresAt.toISOString(),
      provider: download.provider,
    };
  }

  private assertFileIsDownloadable(
    file: Prisma.StoredFileGetPayload<{
      include: {
        exportJobs: {
          select: {
            id: true;
            tenantId: true;
            status: true;
            expiresAt: true;
            exportType: true;
            job: { select: { resultJson: true } };
          };
        };
        documentRenders: true;
        reportSnapshots: { include: { savedReport: true } };
      };
    }>,
  ) {
    if (file.visibility === StoredFileVisibility.EXPORT) {
      const now = new Date();
      const exportLinks = file.exportJobs;
      const hasUnexpiredExport = exportLinks.some(
        (exportJob) =>
          exportJob.tenantId === file.tenantId &&
          exportJob.status === 'COMPLETED' &&
          this.persistedExportArtifact(exportJob.job.resultJson) &&
          (!exportJob.expiresAt || exportJob.expiresAt > now),
      );

      if (!hasUnexpiredExport) {
        throw new BadRequestException('Export file is unavailable or has expired.');
      }
    }
  }

  private persistedExportArtifact(result: Prisma.JsonValue | null) {
    return (
      !!result && typeof result === 'object' && !Array.isArray(result) && result.persisted === true
    );
  }

  private addMinutes(date: Date, minutes: number) {
    return new Date(date.getTime() + minutes * 60 * 1000);
  }
}
