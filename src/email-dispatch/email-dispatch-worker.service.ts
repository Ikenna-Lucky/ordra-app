import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { GmailDeliveryService } from '../access-requests/gmail-delivery.service';
import { currentPermissions, requirePermissions } from '../access/current-permissions';

@Injectable()
export class EmailDispatchWorkerService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly logger = new Logger(EmailDispatchWorkerService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly gmail: GmailDeliveryService,
    private readonly config: ConfigService,
  ) {}
  onModuleInit() {
    if (this.config.get('WORKSPACE_EMAIL_ENABLED') !== 'true') return;
    this.timer = setInterval(() => void this.deliverPending(), 15000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async deliverPending() {
    if (this.running) return;
    this.running = true;
    try {
      // A crash after Gmail accepted a message has an uncertain outcome. Do not automatically resend it.
      await this.prisma.$transaction(async (tx) => {
        const stale = await tx.emailDispatch.findMany({
          where: { status: 'SENDING', updatedAt: { lt: new Date(Date.now() - 300000) } },
        });
        for (const item of stale) {
          const changed = await tx.emailDispatch.updateMany({
            where: { id: item.id, status: 'SENDING', updatedAt: item.updatedAt },
            data: {
              status: 'FAILED',
              failedAt: new Date(),
              errorMessage:
                'Delivery could not be confirmed. Check the sender mailbox before sending again.',
            },
          });
          if (changed.count)
            await tx.backgroundJob.updateMany({
              where: { id: item.jobId, tenantId: item.tenantId, status: 'RUNNING' },
              data: {
                status: 'FAILED',
                finishedAt: new Date(),
                errorMessage: 'Email delivery could not be confirmed.',
              },
            });
        }
      });
      const pending = await this.prisma.emailDispatch.findMany({
        where: { status: 'QUEUED', availableAt: { lte: new Date() }, attemptCount: { lt: 6 } },
        orderBy: { createdAt: 'asc' },
        include: { job: true },
        take: 5,
      });
      for (const item of pending) {
        if (
          item.job.tenantId !== item.tenantId ||
          item.job.jobType !== 'EMAIL' ||
          item.job.status !== 'QUEUED'
        ) {
          await this.prisma.emailDispatch.updateMany({
            where: {
              id: item.id,
              tenantId: item.tenantId,
              status: 'QUEUED',
              attemptCount: item.attemptCount,
              updatedAt: item.updatedAt,
            },
            data: {
              status: 'FAILED',
              failedAt: new Date(),
              errorMessage: 'This email could not be processed. Please contact Ordra support.',
            },
          });
          continue;
        }
        const claimed = await this.prisma.$transaction(async (tx) => {
          const count = await tx.emailDispatch.updateMany({
            where: {
              id: item.id,
              tenantId: item.tenantId,
              status: 'QUEUED',
              attemptCount: item.attemptCount,
              updatedAt: item.updatedAt,
              availableAt: { lte: new Date() },
            },
            data: { status: 'SENDING', attemptCount: { increment: 1 }, errorMessage: null },
          });
          if (!count.count) return false;
          await tx.backgroundJob.update({
            where: { id: item.jobId, tenantId: item.tenantId },
            data: {
              status: 'RUNNING',
              startedAt: new Date(),
              finishedAt: null,
              errorMessage: null,
            },
          });
          return true;
        });
        if (!claimed) continue;
        let delivered = false;
        try {
          const membership = await this.prisma.membership.findFirst({
            where: {
              tenantId: item.tenantId,
              userId: item.requestedByUserId ?? '',
              status: 'ACTIVE',
            },
          });
          const permissions = await currentPermissions(this.prisma, {
            tenantId: item.tenantId,
            userId: item.requestedByUserId ?? undefined,
            membershipId: membership?.id,
          });
          requirePermissions(permissions, 'email.dispatch.manage');
          const providerMessageId = await this.gmail.send(
            item.recipientEmail,
            item.subject,
            item.bodyText ?? '',
            item.bodyHtml ?? undefined,
          );
          delivered = true;
          await this.prisma.$transaction(async (tx) => {
            await tx.emailDispatch.update({
              where: { id: item.id },
              data: {
                status: 'SENT',
                sentAt: new Date(),
                failedAt: null,
                providerMessageId,
                errorMessage: null,
              },
            });
            await tx.backgroundJob.update({
              where: { id: item.jobId, tenantId: item.tenantId },
              data: {
                status: 'COMPLETED',
                progressPercent: 100,
                finishedAt: new Date(),
                resultJson: { providerMessageId },
              },
            });
            await tx.auditEvent.create({
              data: {
                tenantId: item.tenantId,
                userId: item.requestedByUserId,
                action: 'EMAIL_SENT',
                entityType: 'EmailDispatch',
                entityId: item.id,
              },
            });
          });
        } catch (error) {
          if (delivered) {
            this.logger.error(
              'Email was sent but delivery recording failed; automatic resend is disabled.',
            );
            continue;
          }
          // Only explicit pre-send failures and rejected HTTP responses are safe to retry. Network timeouts may have delivered.
          const message = error instanceof Error ? error.message : '';
          const safeRetry =
            /Gmail authorization failed|Gmail access token missing|Gmail delivery failed/.test(
              message,
            );
          const retry = safeRetry && item.attemptCount < 5;
          const detail = retry
            ? 'Email delivery failed. We will retry while attempts remain.'
            : safeRetry
              ? 'We could not send this email after six attempts. Check email setup before trying again.'
              : 'Email was not confirmed. Check your sender mailbox or permissions before trying again.';
          await this.prisma.$transaction(async (tx) => {
            await tx.emailDispatch.update({
              where: { id: item.id },
              data: {
                status: retry ? 'QUEUED' : 'FAILED',
                availableAt: new Date(Date.now() + 60000 * 2 ** item.attemptCount),
                failedAt: retry ? null : new Date(),
                errorMessage: detail,
              },
            });
            await tx.backgroundJob.update({
              where: { id: item.jobId, tenantId: item.tenantId },
              data: {
                status: retry ? 'QUEUED' : 'FAILED',
                finishedAt: retry ? null : new Date(),
                errorMessage: detail,
              },
            });
            if (!retry)
              await tx.auditEvent.create({
                data: {
                  tenantId: item.tenantId,
                  userId: item.requestedByUserId,
                  action: 'EMAIL_DELIVERY_FAILED',
                  entityType: 'EmailDispatch',
                  entityId: item.id,
                  metadata: { attemptCount: item.attemptCount + 1 },
                },
              });
          });
        }
      }
    } catch {
      this.logger.error('Workspace email queue is temporarily unavailable.');
    } finally {
      this.running = false;
    }
  }
}
