import { appConfigValidation } from './app-config.validation';

const base = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://user:password@database.example/ordra',
  TENANT_PROVISIONING_TOKEN: 'test-only-provisioning-token-at-least-32-chars',
  CORS_ALLOWED_ORIGINS: 'https://app.ordra.example',
};

describe('production deployment configuration', () => {
  it('only accepts explicit trusted proxy IP addresses', () => {
    expect(() =>
      appConfigValidation({ ...base, TRUSTED_PROXY_IPS: '127.0.0.1,::1' }),
    ).not.toThrow();
    for (const value of ['true', '*', '0.0.0.0/0', 'proxy.example', '127.0.0.1,']) {
      expect(() => appConfigValidation({ ...base, TRUSTED_PROXY_IPS: value })).toThrow();
    }
  });
  it('requires a private provisioning token and exact HTTPS browser origin', () => {
    expect(() => appConfigValidation(base)).not.toThrow();
    expect(() => appConfigValidation({ ...base, TENANT_PROVISIONING_TOKEN: undefined })).toThrow();
    expect(() => appConfigValidation({ ...base, CORS_ALLOWED_ORIGINS: undefined })).toThrow();
    expect(() => appConfigValidation({ ...base, CORS_ALLOWED_ORIGINS: '*' })).toThrow();
    expect(() =>
      appConfigValidation({ ...base, CORS_ALLOWED_ORIGINS: 'http://app.ordra.example' }),
    ).toThrow();
    expect(() =>
      appConfigValidation({ ...base, CORS_ALLOWED_ORIGINS: 'https://app.ordra.example/path' }),
    ).toThrow();
  });
});
