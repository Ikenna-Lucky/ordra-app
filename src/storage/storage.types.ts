export type StorageProvider = 'placeholder' | 's3_compatible';

export type CreateDownloadUrlInput = {
  storageKey: string;
  fileName: string;
  mimeType: string;
  expiresAt: Date;
};

export type CreateDownloadUrlResult = {
  downloadUrl: string;
  provider: StorageProvider;
};

export interface StorageAdapter {
  readonly provider: StorageProvider;
  createDownloadUrl(input: CreateDownloadUrlInput): Promise<CreateDownloadUrlResult>;
}
