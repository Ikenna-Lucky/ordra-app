import { ConfigService } from '@nestjs/config';
import { StorageService } from './storage.service';

describe('StorageService', () => {
  it('creates placeholder download URLs by default', () => {
    const service = new StorageService(config({}));

    const result = service.createDownloadUrl({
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

  it('uses an S3-compatible public base URL when configured', () => {
    const service = new StorageService(
      config({
        STORAGE_PROVIDER: 's3_compatible',
        STORAGE_PUBLIC_BASE_URL: 'https://files.ordra.test/',
      }),
    );

    expect(
      service.createDownloadUrl({
        storageKey: 'tenants/tenant_1/exports/export_1.json',
        fileName: 'export.json',
        mimeType: 'application/json',
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      }),
    ).toEqual({
      provider: 's3_compatible',
      downloadUrl: 'https://files.ordra.test/tenants/tenant_1/exports/export_1.json',
    });
  });

  it('falls back to placeholder mode when S3-compatible public URL is not configured', () => {
    const service = new StorageService(config({ STORAGE_PROVIDER: 's3_compatible' }));

    const result = service.createDownloadUrl({
      storageKey: 'tenants/tenant_1/exports/export_1.json',
      fileName: 'export.json',
      mimeType: 'application/json',
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });

    expect(result.provider).toBe('placeholder');
  });
});

function config(values: Record<string, unknown>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}
