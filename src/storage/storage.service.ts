import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { CreateDownloadUrlInput, CreateDownloadUrlResult, StorageProvider } from './storage.types';

@Injectable()
export class StorageService {
  private readonly provider: StorageProvider;

  constructor(private readonly config: ConfigService) {
    this.provider = this.config.get<StorageProvider>('STORAGE_PROVIDER') ?? 'placeholder';
  }

  createDownloadUrl(input: CreateDownloadUrlInput): CreateDownloadUrlResult {
    if (this.provider === 's3_compatible') {
      return this.createS3CompatibleDownloadUrl(input);
    }

    return this.createPlaceholderDownloadUrl(input);
  }

  private createPlaceholderDownloadUrl(input: CreateDownloadUrlInput): CreateDownloadUrlResult {
    const token = this.placeholderDownloadToken(input.storageKey, input.expiresAt);

    return {
      downloadUrl: `ordra://stored-files/${encodeURIComponent(input.storageKey)}?token=${token}`,
      provider: 'placeholder',
    };
  }

  private createS3CompatibleDownloadUrl(input: CreateDownloadUrlInput): CreateDownloadUrlResult {
    const publicBaseUrl = this.config.get<string>('STORAGE_PUBLIC_BASE_URL');

    if (!publicBaseUrl) {
      return this.createPlaceholderDownloadUrl(input);
    }

    const baseUrl = publicBaseUrl.replace(/\/+$/, '');

    return {
      downloadUrl: `${baseUrl}/${this.encodeStorageKey(input.storageKey)}`,
      provider: 's3_compatible',
    };
  }

  private placeholderDownloadToken(storageKey: string, expiresAt: Date) {
    return createHash('sha256').update(`${storageKey}:${expiresAt.toISOString()}`).digest('hex');
  }

  private encodeStorageKey(storageKey: string) {
    return storageKey
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
  }
}
