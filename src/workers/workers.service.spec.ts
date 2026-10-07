import { BackgroundJob, BackgroundJobStatus, BackgroundJobType } from '@prisma/client';
import { WorkersService } from './workers.service';

describe('WorkersService', () => {
  it('claims the oldest queued job and marks successful handler output complete', async () => {
    const queuedJob = backgroundJob({ id: 'job_1', status: BackgroundJobStatus.QUEUED });
    const runningJob = backgroundJob({ id: 'job_1', status: BackgroundJobStatus.RUNNING });
    const completedJob = backgroundJob({
      id: 'job_1',
      status: BackgroundJobStatus.COMPLETED,
      progressPercent: 100,
    });
    const tx = {
      backgroundJob: {
        findFirst: jest.fn().mockResolvedValue(queuedJob),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(runningJob),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
      backgroundJob: {
        update: jest.fn().mockResolvedValue(completedJob),
      },
    };
    const service = new WorkersService(prisma as never);
    const handler = jest.fn().mockResolvedValue({ exportedRows: 5 });

    service.registerHandler(BackgroundJobType.EXPORT, handler);

    await expect(service.runNextQueuedJob([BackgroundJobType.EXPORT])).resolves.toEqual({
      processed: true,
      job: completedJob,
    });

    expect(tx.backgroundJob.findFirst).toHaveBeenCalledWith({
      where: {
        status: BackgroundJobStatus.QUEUED,
        jobType: { in: [BackgroundJobType.EXPORT] },
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(tx.backgroundJob.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'job_1',
        status: BackgroundJobStatus.QUEUED,
      },
      data: {
        status: BackgroundJobStatus.RUNNING,
        progressPercent: 0,
        errorMessage: null,
        startedAt: expect.any(Date) as Date,
      },
    });
    expect(handler).toHaveBeenCalledWith(runningJob);
    expect(prisma.backgroundJob.update).toHaveBeenCalledWith({
      where: { id: 'job_1' },
      data: {
        status: BackgroundJobStatus.COMPLETED,
        progressPercent: 100,
        resultJson: { exportedRows: 5 },
        errorMessage: null,
        finishedAt: expect.any(Date) as Date,
      },
    });
  });

  it('returns without mutating when there are no queued jobs', async () => {
    const tx = {
      backgroundJob: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
      backgroundJob: {
        update: jest.fn(),
      },
    };
    const service = new WorkersService(prisma as never);

    await expect(service.runNextQueuedJob()).resolves.toEqual({
      processed: false,
      reason: 'NO_QUEUED_JOB',
    });

    expect(prisma.backgroundJob.update).not.toHaveBeenCalled();
  });

  it('leaves an already-claimed job unprocessed when the optimistic claim loses', async () => {
    const tx = {
      backgroundJob: {
        findFirst: jest.fn().mockResolvedValue(backgroundJob({ id: 'job_1' })),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
      backgroundJob: {
        update: jest.fn(),
      },
    };
    const service = new WorkersService(prisma as never);

    await expect(service.runNextQueuedJob()).resolves.toEqual({
      processed: false,
      reason: 'NO_QUEUED_JOB',
    });

    expect(prisma.backgroundJob.update).not.toHaveBeenCalled();
  });

  it('marks the job failed when the registered handler throws', async () => {
    const runningJob = backgroundJob({ id: 'job_1', status: BackgroundJobStatus.RUNNING });
    const failedJob = backgroundJob({ id: 'job_1', status: BackgroundJobStatus.FAILED });
    const tx = {
      backgroundJob: {
        findFirst: jest.fn().mockResolvedValue(backgroundJob({ id: 'job_1' })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(runningJob),
      },
    };
    const prisma = {
      $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
      backgroundJob: {
        update: jest.fn().mockResolvedValue(failedJob),
      },
    };
    const service = new WorkersService(prisma as never);

    service.registerHandler(
      BackgroundJobType.EXPORT,
      jest.fn().mockRejectedValue(new Error('Storage unavailable')),
    );

    await expect(service.runNextQueuedJob()).resolves.toEqual({
      processed: true,
      job: failedJob,
    });

    expect(prisma.backgroundJob.update).toHaveBeenCalledWith({
      where: { id: 'job_1' },
      data: {
        status: BackgroundJobStatus.FAILED,
        errorMessage: 'Storage unavailable',
        finishedAt: expect.any(Date) as Date,
      },
    });
  });
});

function backgroundJob(overrides: Partial<BackgroundJob> = {}): BackgroundJob {
  return {
    id: 'job_1',
    tenantId: 'tenant_1',
    jobType: BackgroundJobType.EXPORT,
    status: BackgroundJobStatus.QUEUED,
    progressPercent: null,
    payloadJson: null,
    resultJson: null,
    errorMessage: null,
    createdByUserId: 'user_1',
    startedAt: null,
    finishedAt: null,
    createdAt: new Date('2026-10-06T10:00:00.000Z'),
    updatedAt: new Date('2026-10-06T10:00:00.000Z'),
    ...overrides,
  };
}
