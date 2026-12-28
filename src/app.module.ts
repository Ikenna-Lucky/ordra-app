import { AccessRequestsModule } from './access-requests/access-requests.module';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RoutePolicyGuard } from './access/route-policy.guard';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { AccessModule } from './access/access.module';
import { AuthModule } from './auth/auth.module';
import { AuditModule } from './audit/audit.module';
import { AuditEventsModule } from './audit/audit-events.module';
import { appConfigValidation } from './config/app-config.validation';
import { DatabaseModule } from './database/database.module';
import { DocumentRendersModule } from './document-renders/document-renders.module';
import { EmailDispatchModule } from './email-dispatch/email-dispatch.module';
import { ExportsModule } from './exports/exports.module';
import { FilesModule } from './files/files.module';
import { FinanceModule } from './finance/finance.module';
import { HealthModule } from './health/health.module';
import { IdentityModule } from './identity/identity.module';
import { IdempotencyModule } from './idempotency/idempotency.module';
import { InventoryModule } from './inventory/inventory.module';
import { MasterDataModule } from './master-data/master-data.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OperationsModule } from './operations/operations.module';
import { PaymentGatewaysModule } from './payment-gateways/payment-gateways.module';
import { PlatformAuthModule } from './platform-auth/platform-auth.module';
import { PlatformOperationsModule } from './platform-operations/platform-operations.module';
import { PurchasingModule } from './purchasing/purchasing.module';
import { ReportsModule } from './reports/reports.module';
import { SalesModule } from './sales/sales.module';
import { TenantsModule } from './tenants/tenants.module';
import { TenancyModule } from './tenancy/tenancy.module';
import { WorkersModule } from './workers/workers.module';

@Module({
  providers: [{ provide: APP_GUARD, useClass: RoutePolicyGuard }],
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: appConfigValidation,
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["x-ordra-provisioning-token"]',
            'req.headers["x-ordra-gateway-secret"]',
            'res.headers["set-cookie"]',
          ],
          censor: '[REDACTED]',
        },
        transport:
          process.env.NODE_ENV === 'development'
            ? {
                target: 'pino-pretty',
                options: {
                  singleLine: true,
                },
              }
            : undefined,
      },
    }),
    DatabaseModule,
    AccessRequestsModule,
    HealthModule,
    AuthModule,
    TenancyModule,
    AccessModule,
    TenantsModule,
    IdentityModule,
    MasterDataModule,
    InventoryModule,
    SalesModule,
    PurchasingModule,
    FinanceModule,
    DocumentRendersModule,
    EmailDispatchModule,
    ExportsModule,
    FilesModule,
    NotificationsModule,
    OperationsModule,
    PaymentGatewaysModule,
    PlatformAuthModule,
    PlatformOperationsModule,
    ReportsModule,
    AuditModule,
    AuditEventsModule,
    IdempotencyModule,
    WorkersModule,
  ],
})
export class AppModule {}
