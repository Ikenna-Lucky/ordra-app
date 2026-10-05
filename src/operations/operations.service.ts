import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { BackgroundJobQueryDto } from './dto/background-job-query.dto';

@Injectable()
export class OperationsService {
  constructor(private readonly prisma: PrismaService) {}

  listBackgroundJobs(context: TenantContext, query: BackgroundJobQueryDto) {
    return this.prisma.backgroundJob.findMany({
      where: {
        tenantId: context.tenantId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.jobType ? { jobType: query.jobType } : {}),
      },
      include: this.backgroundJobInclude(),
      orderBy: { createdAt: 'desc' },
      take: query.take ?? 50,
    });
  }

  async getBackgroundJob(context: TenantContext, jobId: string) {
    const job = await this.prisma.backgroundJob.findFirst({
      where: {
        id: jobId,
        tenantId: context.tenantId,
      },
      include: this.backgroundJobInclude(),
    });

    if (!job) {
      throw new NotFoundException('Background job not found for this tenant.');
    }

    return job;
  }

  async getCurrentSubscription(context: TenantContext) {
    const subscription = await this.prisma.tenantSubscription.findFirst({
      where: { tenantId: context.tenantId },
      include: { platformPlan: true },
      orderBy: { currentPeriodEnd: 'desc' },
    });

    if (!subscription) {
      throw new NotFoundException('Tenant subscription not found.');
    }

    return subscription;
  }

  listPlatformInvoices(context: TenantContext) {
    return this.prisma.platformSubscriptionInvoice.findMany({
      where: { tenantId: context.tenantId },
      orderBy: [{ dueDate: 'desc' }, { createdAt: 'desc' }],
    });
  }

  private backgroundJobInclude() {
    return {
      createdByUser: { select: { id: true, email: true, displayName: true } },
      // Linked records explain why a job exists without letting this console mutate worker state.
      exportJobs: { select: { id: true, exportType: true, subject: true, status: true } },
      emailDispatches: { select: { id: true, recipientEmail: true, subject: true, status: true } },
      documentRenders: { select: { id: true, entityType: true, entityId: true, status: true } },
      reportSnapshots: { select: { id: true, reportKey: true, status: true } },
    };
  }
}
