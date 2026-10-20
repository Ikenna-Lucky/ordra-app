import { Readable } from 'stream';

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

export type PutObjectInput = {
  storageKey: string;
  body: string | Buffer | Readable;
  contentLength?: number;
  mimeType: string;
  checksum?: string;
};

export type PutObjectResult = {
  storageKey: string;
  provider: StorageProvider;
  persisted: boolean;
};

export interface StorageAdapter {
  readonly provider: StorageProvider;
  createDownloadUrl(input: CreateDownloadUrlInput): Promise<CreateDownloadUrlResult>;
  putObject(input: PutObjectInput): Promise<PutObjectResult>;
}
