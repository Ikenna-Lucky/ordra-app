import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  CreateDownloadUrlInput,
  CreateDownloadUrlResult,
  PutObjectInput,
  PutObjectResult,
  StorageProvider,
} from './storage.types';

@Injectable()
export class StorageService {
  private readonly provider: StorageProvider;
  private readonly s3Client?: S3Client;
  private readonly s3Bucket?: string;

  constructor(private readonly config: ConfigService) {
    this.provider = this.config.get<StorageProvider>('STORAGE_PROVIDER') ?? 'placeholder';
    this.s3Bucket = this.config.get<string>('STORAGE_S3_BUCKET');

    if (this.provider === 's3_compatible') {
      this.s3Client = new S3Client({
        endpoint: this.config.get<string>('STORAGE_S3_ENDPOINT'),
        region: this.config.get<string>('STORAGE_S3_REGION') ?? 'auto',
        forcePathStyle: true,
        credentials: {
          accessKeyId: this.config.getOrThrow<string>('STORAGE_ACCESS_KEY_ID'),
          secretAccessKey: this.config.getOrThrow<string>('STORAGE_SECRET_ACCESS_KEY'),
        },
      });
    }
  }

  async createDownloadUrl(input: CreateDownloadUrlInput): Promise<CreateDownloadUrlResult> {
    if (this.provider === 's3_compatible') {
      return this.createSignedS3DownloadUrl(input);
    }

    throw new ServiceUnavailableException('File storage is not configured for downloads.');
  }

  async putObject(input: PutObjectInput): Promise<PutObjectResult> {
    if (this.provider === 's3_compatible') {
      await this.putS3CompatibleObject(input);

      return {
        storageKey: input.storageKey,
        provider: 's3_compatible',
        persisted: true,
      };
    }

    return {
      storageKey: input.storageKey,
      provider: 'placeholder',
      persisted: false,
    };
  }

  assertPersistentStorageConfigured() {
    if (this.provider !== 's3_compatible' || !this.s3Client || !this.s3Bucket) {
      throw new ServiceUnavailableException('Export storage is not configured.');
    }
  }

  async deleteObject(storageKey: string) {
    this.assertPersistentStorageConfigured();
    await this.requiredS3Client().send(
      new DeleteObjectCommand({ Bucket: this.requiredS3Bucket(), Key: storageKey }),
      { abortSignal: AbortSignal.timeout(10000) },
    );
  }

  private async createSignedS3DownloadUrl(
    input: CreateDownloadUrlInput,
  ): Promise<CreateDownloadUrlResult> {
    try {
      await this.requiredS3Client().send(
        new HeadObjectCommand({
          Bucket: this.requiredS3Bucket(),
          Key: input.storageKey,
        }),
      );
    } catch {
      throw new ServiceUnavailableException('The stored file is not available for download.');
    }
    const command = new GetObjectCommand({
      Bucket: this.requiredS3Bucket(),
      Key: input.storageKey,
      ResponseContentDisposition: `attachment; filename="${this.safeFileName(input.fileName)}"`,
      ResponseContentType: input.mimeType,
    });
    const expiresIn = Math.min(
      604800,
      Math.max(1, Math.floor((input.expiresAt.getTime() - Date.now()) / 1000)),
    );

    return {
      downloadUrl: await getSignedUrl(this.requiredS3Client(), command, { expiresIn }),
      provider: 's3_compatible',
    };
  }

  private async putS3CompatibleObject(input: PutObjectInput) {
    await this.requiredS3Client().send(
      new PutObjectCommand({
        Bucket: this.requiredS3Bucket(),
        Key: input.storageKey,
        Body: input.body,
        ContentLength: input.contentLength,
        ContentType: input.mimeType,
        Metadata: input.checksum ? { sha256: input.checksum } : undefined,
      }),
    );
  }

  private requiredS3Client() {
    if (!this.s3Client) {
      throw new Error('S3-compatible storage client is not configured.');
    }

    return this.s3Client;
  }

  private requiredS3Bucket() {
    if (!this.s3Bucket) {
      throw new Error('S3-compatible storage bucket is not configured.');
    }

    return this.s3Bucket;
  }

  private safeFileName(fileName: string) {
    return fileName.replace(/["\r\n]/g, '_');
  }
}
