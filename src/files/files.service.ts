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
            job: { select: { resultJson: true } },
          },
        },
      },
    });

    if (!file) {
      throw new NotFoundException('Stored file not found for this tenant.');
    }

    this.assertFileIsDownloadable(file);

    if (file.visibility === StoredFileVisibility.EXPORT) {
      await this.assertExportPermission(context);
    }

    const expiresAt = this.addMinutes(new Date(), this.downloadUrlTtlMinutes);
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
            job: { select: { resultJson: true } };
          };
        };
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

  private async assertExportPermission(context: TenantContext) {
    const membership = context.membershipId
      ? await this.prisma.membership.findFirst({
          where: { id: context.membershipId, tenantId: context.tenantId, status: 'ACTIVE' },
          select: {
            roles: {
              select: {
                role: {
                  select: {
                    tenantId: true,
                    permissions: { select: { permission: { select: { key: true } } } },
                  },
                },
              },
            },
          },
        })
      : null;
    const allowed = membership?.roles.some(
      ({ role }) =>
        role.tenantId === context.tenantId &&
        role.permissions.some(
          ({ permission }) =>
            permission.key === 'exports.manage' ||
            permission.key === 'operations.data_export.manage',
        ),
    );
    if (!allowed) {
      throw new ForbiddenException('Export permission is required to download this file.');
    }
  }

  private addMinutes(date: Date, minutes: number) {
    return new Date(date.getTime() + minutes * 60 * 1000);
  }
}
