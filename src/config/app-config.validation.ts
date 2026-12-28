import { z } from 'zod';
import { isIP } from 'node:net';

const appConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url().optional(),
    CORS_ALLOWED_ORIGINS: z.string().optional(),
    TRUSTED_PROXY_IPS: z
      .string()
      .optional()
      .refine(
        (value) => !value || value.split(',').every((address) => isIP(address.trim()) !== 0),
        'TRUSTED_PROXY_IPS must contain exact proxy IP addresses separated by commas.',
      ),
    TENANT_PROVISIONING_TOKEN: z.string().min(32).optional(),
    GATEWAY_SECRET: z.string().min(32).optional(),
    ONBOARDING_EMAIL_PROVIDER: z.enum(['disabled', 'gmail']).default('disabled'),
    WORKSPACE_EMAIL_ENABLED: z.enum(['true', 'false']).default('false'),
    RETENTION_CLEANUP_ENABLED: z.enum(['true', 'false']).default('false'),
    PUBLIC_APP_URL: z
      .string()
      .url()
      .default('http://localhost:3000')
      .refine((value) => {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
      }, 'Use an exact app origin without a path or trailing slash.'),
    ACCESS_REQUEST_REVIEW_EMAIL: z.string().email().optional(),
    GMAIL_SENDER_EMAIL: z.string().email().optional(),
    GMAIL_CLIENT_ID: z.string().min(1).optional(),
    GMAIL_CLIENT_SECRET: z.string().min(1).optional(),
    GMAIL_REFRESH_TOKEN: z.string().min(1).optional(),
    STORAGE_PROVIDER: z.enum(['placeholder', 's3_compatible']).default('placeholder'),
    STORAGE_S3_ENDPOINT: z.string().url().optional(),
    STORAGE_S3_REGION: z.string().min(1).optional(),
    STORAGE_S3_BUCKET: z.string().min(1).optional(),
    STORAGE_ACCESS_KEY_ID: z.string().min(1).optional(),
    STORAGE_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    STORAGE_PUBLIC_BASE_URL: z.string().url().optional(),
    PAYMENT_GATEWAY_PROVIDER: z
      .enum(['disabled', 'auto', 'paystack', 'stripe'])
      .default('disabled'),
    PAYSTACK_SECRET_KEY: z.string().min(1).optional(),
    PAYSTACK_CALLBACK_URL: z.string().url().optional(),
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
    STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
    STRIPE_SUCCESS_URL: z.string().url().optional(),
    STRIPE_CANCEL_URL: z.string().url().optional(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((config, context) => {
    if (config.ONBOARDING_EMAIL_PROVIDER === 'gmail' || config.WORKSPACE_EMAIL_ENABLED === 'true') {
      for (const key of [
        'GMAIL_SENDER_EMAIL',
        'GMAIL_CLIENT_ID',
        'GMAIL_CLIENT_SECRET',
        'GMAIL_REFRESH_TOKEN',
        'ACCESS_REQUEST_REVIEW_EMAIL',
      ] as const) {
        if (!config[key])
          context.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required for Gmail delivery.`,
          });
      }
    }
    if (config.NODE_ENV === 'production' && !config.PUBLIC_APP_URL.startsWith('https://'))
      context.addIssue({
        code: 'custom',
        path: ['PUBLIC_APP_URL'],
        message: 'Use HTTPS for production invitations.',
      });
    if (config.NODE_ENV === 'production') {
      if (!config.CORS_ALLOWED_ORIGINS?.trim()) {
        context.addIssue({
          code: 'custom',
          path: ['CORS_ALLOWED_ORIGINS'],
          message: 'CORS_ALLOWED_ORIGINS is required in production.',
        });
      }
      if (!config.TENANT_PROVISIONING_TOKEN) {
        context.addIssue({
          code: 'custom',
          path: ['TENANT_PROVISIONING_TOKEN'],
          message: 'TENANT_PROVISIONING_TOKEN is required in production.',
        });
      }
      if (!config.GATEWAY_SECRET) {
        context.addIssue({
          code: 'custom',
          path: ['GATEWAY_SECRET'],
          message: 'GATEWAY_SECRET is required in production.',
        });
      }
      for (const origin of (config.CORS_ALLOWED_ORIGINS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)) {
        try {
          const parsed = new URL(origin);
          if (parsed.protocol !== 'https:' || parsed.origin !== origin) {
            throw new Error('Origin must be an HTTPS origin.');
          }
        } catch {
          context.addIssue({
            code: 'custom',
            path: ['CORS_ALLOWED_ORIGINS'],
            message:
              'Production browser origins must be exact HTTPS origins, without paths or trailing slashes.',
          });
        }
      }
    }

    if (config.STORAGE_PROVIDER !== 's3_compatible') {
      return;
    }

    for (const key of [
      'STORAGE_S3_ENDPOINT',
      'STORAGE_S3_BUCKET',
      'STORAGE_ACCESS_KEY_ID',
      'STORAGE_SECRET_ACCESS_KEY',
    ] as const) {
      if (!config[key]) {
        context.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when STORAGE_PROVIDER=s3_compatible.`,
        });
      }
    }

    if (config.PAYMENT_GATEWAY_PROVIDER === 'paystack' && !config.PAYSTACK_SECRET_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['PAYSTACK_SECRET_KEY'],
        message: 'PAYSTACK_SECRET_KEY is required when PAYMENT_GATEWAY_PROVIDER=paystack.',
      });
    }

    if (
      config.PAYMENT_GATEWAY_PROVIDER === 'stripe' ||
      config.PAYMENT_GATEWAY_PROVIDER === 'auto'
    ) {
      for (const key of [
        'STRIPE_SECRET_KEY',
        'STRIPE_WEBHOOK_SECRET',
        'STRIPE_SUCCESS_URL',
        'STRIPE_CANCEL_URL',
      ] as const) {
        if (!config[key]) {
          context.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when PAYMENT_GATEWAY_PROVIDER is stripe or auto.`,
          });
        }
      }
    }
  });

export function appConfigValidation(config: Record<string, unknown>) {
  return appConfigSchema.parse(config);
}
