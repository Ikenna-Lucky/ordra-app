import { BackgroundJob, Prisma } from '@prisma/client';

export type ClaimedBackgroundJob = BackgroundJob;

export type WorkerJobResult = Prisma.InputJsonValue | void;

export type WorkerJobHandler = (job: ClaimedBackgroundJob) => Promise<WorkerJobResult>;

export type WorkerRunResult =
  | {
      processed: false;
      reason: 'NO_QUEUED_JOB';
    }
  | {
      processed: true;
      job: BackgroundJob;
    };
