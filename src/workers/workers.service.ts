import { Injectable, Logger } from '@nestjs/common';
import { BackgroundJob, BackgroundJobStatus, BackgroundJobType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { WorkerJobHandler, WorkerRunResult } from './workers.types';

@Injectable()
export class WorkersService {
  private readonly logger = new Logger(WorkersService.name);
  private readonly handlers = new Map<BackgroundJobType, WorkerJobHandler>();

  constructor(private readonly prisma: PrismaService) {}

  registerHandler(jobType: BackgroundJobType, handler: WorkerJobHandler) {
    this.handlers.set(jobType, handler);
  }

  async runNextQueuedJob(jobTypes?: BackgroundJobType[]): Promise<WorkerRunResult> {
    const job = await this.claimNextQueuedJob(jobTypes);

    if (!job) {
      return { processed: false, reason: 'NO_QUEUED_JOB' };
    }

    const handler = this.handlers.get(job.jobType);

    try {
      if (!handler) {
        throw new Error(`No worker handler registered for ${job.jobType}.`);
      }

      const result = await handler(job);
      const completedJob = await this.markJobCompleted(job.id, result);

      return { processed: true, job: completedJob };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown worker failure.';
      this.logger.error(`Background job ${job.id} failed: ${message}`);
      const failedJob = await this.markJobFailed(job.id, message);

      return { processed: true, job: failedJob };
    }
  }

  private claimNextQueuedJob(jobTypes?: BackgroundJobType[]): Promise<BackgroundJob | null> {
    return this.prisma.$transaction(async (tx) => {
      const candidate = await tx.backgroundJob.findFirst({
        where: {
          status: BackgroundJobStatus.QUEUED,
          ...(jobTypes?.length ? { jobType: { in: jobTypes } } : {}),
        },
        orderBy: { createdAt: 'asc' },
      });

      if (!candidate) {
        return null;
      }

      const claimed = await tx.backgroundJob.updateMany({
        where: {
          id: candidate.id,
          status: BackgroundJobStatus.QUEUED,
        },
        data: {
          status: BackgroundJobStatus.RUNNING,
          progressPercent: 0,
          errorMessage: null,
          startedAt: new Date(),
        },
      });

      if (claimed.count !== 1) {
        return null;
      }

      return tx.backgroundJob.findUniqueOrThrow({
        where: { id: candidate.id },
      });
    });
  }

  private markJobCompleted(jobId: string, result: Prisma.InputJsonValue | void) {
    return this.prisma.backgroundJob.update({
      where: { id: jobId },
      data: {
        status: BackgroundJobStatus.COMPLETED,
        progressPercent: 100,
        resultJson: result === undefined ? Prisma.JsonNull : result,
        errorMessage: null,
        finishedAt: new Date(),
      },
    });
  }

  private markJobFailed(jobId: string, errorMessage: string) {
    return this.prisma.backgroundJob.update({
      where: { id: jobId },
      data: {
        status: BackgroundJobStatus.FAILED,
        errorMessage,
        finishedAt: new Date(),
      },
    });
  }
}
