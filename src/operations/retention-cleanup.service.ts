import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantRetentionSubject } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { StorageService } from '../storage/storage.service';

@Injectable()
export class RetentionCleanupService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly logger = new Logger(RetentionCleanupService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}
  onModuleInit() {
    if (this.config.get('RETENTION_CLEANUP_ENABLED') !== 'true') return;
    this.timer = setInterval(() => void this.runScheduled(), 3600000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private async runScheduled() {
    if (this.running) return;
    this.running = true;
    try {
      const tenants = await this.prisma.tenant.findMany({
        where: {
          status: 'ACTIVE',
          retentionPolicies: { some: { isEnabled: true, legalHold: false } },
        },
        select: { id: true },
      });
      for (const tenant of tenants) {
        try {
          await this.cleanupTenant(tenant.id);
        } catch {
          this.logger.error(
            `Retention cleanup failed for tenant ${tenant.id}; it will be retried.`,
          );
        }
      }
    } catch {
      this.logger.error('Retention policies could not be loaded; cleanup will be retried.');
    } finally {
      this.running = false;
    }
  }
  async cleanupTenant(tenantId: string, now = new Date()) {
    return this.prisma.$transaction(
      async (tx) => {
        // The policy editor takes the same lock, so a legal hold cannot race with a cleanup batch.
        await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`;
        const policies = await tx.tenantRetentionPolicy.findMany({ where: { tenantId } });
        if (policies.some((p) => p.legalHold)) return { deleted: 0, held: true };
        const fileDeletionDeadline = Date.now() + 45000;
        let deleted = 0;
        for (const policy of policies) {
          if (!policy.isEnabled) continue;
          const minimum =
            policy.subject === 'AUDIT_EVENTS' || policy.subject === 'SUPPORT_ACCESS_GRANTS'
              ? 365
              : 30;
          if (policy.retainForDays < minimum) continue;
          const cutoff = new Date(now.getTime() - policy.retainForDays * 86400000);
          const scope = { tenantId, createdAt: { lt: cutoff } };
          // Bound each subject to one batch per run. Financial source records are never cleanup targets.
          switch (policy.subject) {
            case TenantRetentionSubject.AUDIT_EVENTS: {
              const rows = await tx.auditEvent.findMany({
                where: scope,
                select: { id: true },
                take: 100,
              });
              deleted += (
                await tx.auditEvent.deleteMany({
                  where: { ...scope, id: { in: rows.map((r) => r.id) } },
                })
              ).count;
              break;
            }
            case TenantRetentionSubject.NOTIFICATIONS: {
              const rows = await tx.notification.findMany({
                where: scope,
                select: { id: true },
                take: 100,
              });
              deleted += (
                await tx.notification.deleteMany({
                  where: { ...scope, id: { in: rows.map((r) => r.id) } },
                })
              ).count;
              break;
            }
            case TenantRetentionSubject.SUPPORT_ACCESS_GRANTS: {
              const where = { ...scope, expiresAt: { lt: cutoff } };
              const rows = await tx.supportAccessGrant.findMany({
                where,
                select: { id: true },
                take: 100,
              });
              deleted += (
                await tx.supportAccessGrant.deleteMany({
                  where: { ...where, id: { in: rows.map((r) => r.id) } },
                })
              ).count;
              break;
            }
            case TenantRetentionSubject.DOCUMENT_RENDERS: {
              const where = {
                ...scope,
                status: {
                  in: ['RENDERED', 'FAILED', 'CANCELLED'] as (
                    'RENDERED' | 'FAILED' | 'CANCELLED'
                  )[],
                },
                updatedAt: { lt: cutoff },
              };
              const rows = await tx.documentRender.findMany({
                where,
                select: { id: true },
                take: 100,
              });
              deleted += (
                await tx.documentRender.deleteMany({
                  where: { ...where, id: { in: rows.map((r) => r.id) } },
                })
              ).count;
              break;
            }
            case TenantRetentionSubject.EXPORT_JOBS: {
              const where = {
                ...scope,
                status: {
                  in: ['COMPLETED', 'FAILED', 'EXPIRED'] as ('COMPLETED' | 'FAILED' | 'EXPIRED')[],
                },
                updatedAt: { lt: cutoff },
              };
              const rows = await tx.exportJob.findMany({ where, select: { id: true }, take: 100 });
              deleted += (
                await tx.exportJob.deleteMany({
                  where: { ...where, id: { in: rows.map((r) => r.id) } },
                })
              ).count;
              break;
            }
            case TenantRetentionSubject.BACKGROUND_JOBS: {
              const where = {
                ...scope,
                finishedAt: { lt: cutoff },
                status: {
                  in: ['COMPLETED', 'FAILED', 'CANCELLED'] as (
                    'COMPLETED' | 'FAILED' | 'CANCELLED'
                  )[],
                },
                exportJobs: { none: {} },
                documentRenders: { none: {} },
                emailDispatches: { none: {} },
                reportSnapshots: { none: {} },
              };
              const rows = await tx.backgroundJob.findMany({
                where,
                select: { id: true },
                take: 100,
              });
              deleted += (
                await tx.backgroundJob.deleteMany({
                  where: { ...where, id: { in: rows.map((r) => r.id) } },
                })
              ).count;
              break;
            }
            case TenantRetentionSubject.STORED_FILES: {
              const rows = await tx.storedFile.findMany({
                where: {
                  ...scope,
                  exportJobs: { none: {} },
                  documentRenders: { none: {} },
                  reportSnapshots: { none: {} },
                },
                take: 10,
              });
              for (const file of rows) {
                if (Date.now() + 12000 > fileDeletionDeadline) break;
                if (!file.storageKey.startsWith(`tenants/${tenantId}/`)) continue;
                await tx.$queryRaw`SELECT id FROM "StoredFile" WHERE id = ${file.id} FOR UPDATE`;
                // Parent locks block concurrent FK links while the object is removed.
                const linked = await tx.storedFile.findFirst({
                  where: {
                    id: file.id,
                    exportJobs: { none: {} },
                    documentRenders: { none: {} },
                    reportSnapshots: { none: {} },
                  },
                });
                if (!linked) continue;
                await this.storage.deleteObject(file.storageKey);
                deleted += (await tx.storedFile.deleteMany({ where: { id: file.id, tenantId } }))
                  .count;
              }
              break;
            }
          }
        }
        if (deleted)
          await tx.auditEvent.create({
            data: {
              tenantId,
              action: 'RETENTION_CLEANUP_COMPLETED',
              entityType: 'Tenant',
              entityId: tenantId,
              metadata: { deleted, runAt: now.toISOString() },
            },
          });
        return { deleted, held: false };
      },
      { timeout: 60000 },
    );
  }
}
