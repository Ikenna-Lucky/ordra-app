import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StoredFileVisibility } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';

@Injectable()
export class FilesService {
  private readonly downloadUrlTtlMinutes = 5;

  constructor(private readonly prisma: PrismaService) {}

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
            status: true,
            expiresAt: true,
          },
        },
      },
    });

    if (!file) {
      throw new NotFoundException('Stored file not found for this tenant.');
    }

    this.assertFileIsDownloadable(file);

    const expiresAt = this.addMinutes(new Date(), this.downloadUrlTtlMinutes);
    const downloadToken = this.placeholderDownloadToken(context.tenantId, file.id, expiresAt);
    const downloadUrl = `ordra://stored-files/${file.id}?token=${downloadToken}`;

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
      downloadUrl,
      expiresAt: expiresAt.toISOString(),
      provider: 'PLACEHOLDER',
    };
  }

  private assertFileIsDownloadable(
    file: Prisma.StoredFileGetPayload<{
      include: {
        exportJobs: {
          select: {
            id: true;
            status: true;
            expiresAt: true;
          };
        };
      };
    }>,
  ) {
    if (file.visibility === StoredFileVisibility.EXPORT) {
      const now = new Date();
      const exportLinks = file.exportJobs;
      const hasUnexpiredExport = exportLinks.some(
        (exportJob) => !exportJob.expiresAt || exportJob.expiresAt > now,
      );

      if (exportLinks.length > 0 && !hasUnexpiredExport) {
        throw new BadRequestException('Export file has expired and cannot be downloaded.');
      }
    }
  }

  private placeholderDownloadToken(tenantId: string, fileId: string, expiresAt: Date) {
    return createHash('sha256')
      .update(`${tenantId}:${fileId}:${expiresAt.toISOString()}`)
      .digest('hex');
  }

  private addMinutes(date: Date, minutes: number) {
    return new Date(date.getTime() + minutes * 60 * 1000);
  }
}
