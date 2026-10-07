import { S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { StorageService } from './storage.service';

describe('StorageService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('creates placeholder download URLs by default', async () => {
    const service = new StorageService(config({}));

    const result = await service.createDownloadUrl({
      storageKey: 'tenants/tenant_1/exports/export_1.json',
      fileName: 'export.json',
      mimeType: 'application/json',
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });

    expect(result.provider).toBe('placeholder');
    expect(result.downloadUrl).toContain(
      'ordra://stored-files/tenants%2Ftenant_1%2Fexports%2Fexport_1.json?token=',
    );
  });

  it('creates signed S3-compatible download URLs when configured', async () => {
    const service = new StorageService(
      config({
        STORAGE_PROVIDER: 's3_compatible',
        STORAGE_S3_ENDPOINT: 'https://example-account.r2.cloudflarestorage.com',
        STORAGE_S3_REGION: 'auto',
        STORAGE_S3_BUCKET: 'ordra-test-files',
        STORAGE_ACCESS_KEY_ID: 'test-access-key',
        STORAGE_SECRET_ACCESS_KEY: 'test-secret-key',
      }),
    );

    const result = await service.createDownloadUrl({
      storageKey: 'tenants/tenant_1/exports/export_1.json',
      fileName: 'export.json',
      mimeType: 'application/json',
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });

    expect(result.provider).toBe('s3_compatible');
    expect(result.downloadUrl).toContain('https://example-account.r2.cloudflarestorage.com');
    expect(result.downloadUrl).toContain('X-Amz-Signature=');
  });

  it('uploads objects to S3-compatible storage when configured', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never);
    const service = new StorageService(
      config({
        STORAGE_PROVIDER: 's3_compatible',
        STORAGE_S3_ENDPOINT: 'https://example-account.r2.cloudflarestorage.com',
        STORAGE_S3_REGION: 'auto',
        STORAGE_S3_BUCKET: 'ordra-test-files',
        STORAGE_ACCESS_KEY_ID: 'test-access-key',
        STORAGE_SECRET_ACCESS_KEY: 'test-secret-key',
      }),
    );

    await expect(
      service.putObject({
        storageKey: 'tenants/tenant_1/exports/export_1.json',
        body: '{"ok":true}',
        mimeType: 'application/json',
        checksum: 'checksum_1',
      }),
    ).resolves.toEqual({
      storageKey: 'tenants/tenant_1/exports/export_1.json',
      provider: 's3_compatible',
      persisted: true,
    });

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not persist objects in placeholder mode', async () => {
    const service = new StorageService(config({}));

    await expect(
      service.putObject({
        storageKey: 'tenants/tenant_1/exports/export_1.json',
        body: '{"ok":true}',
        mimeType: 'application/json',
      }),
    ).resolves.toEqual({
      storageKey: 'tenants/tenant_1/exports/export_1.json',
      provider: 'placeholder',
      persisted: false,
    });
  });
});

function config(values: Record<string, unknown>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
    getOrThrow: jest.fn((key: string) => {
      const value = values[key];

      if (value === undefined) {
        throw new Error(`Missing config key ${key}`);
      }

      return value;
    }),
  } as unknown as ConfigService;
}
