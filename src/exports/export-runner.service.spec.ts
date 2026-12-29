import { BackgroundJobType } from '@prisma/client';
import { ExportRunnerService } from './export-runner.service';

describe('ExportRunnerService', () => {
  afterEach(() => jest.useRealTimers());

  it('checks for interrupted exports, polls queued work and stops on shutdown', async () => {
    jest.useFakeTimers();
    const workers = {
      runNextQueuedJob: jest.fn().mockResolvedValue({ processed: false, reason: 'NO_QUEUED_JOB' }),
    };
    const exports = { failInterruptedExports: jest.fn().mockResolvedValue(undefined) };
    const runner = new ExportRunnerService(workers as never, exports as never);
    runner.onModuleInit();

    await jest.advanceTimersByTimeAsync(5_000);
    expect(exports.failInterruptedExports).toHaveBeenCalledTimes(1);
    expect(workers.runNextQueuedJob).toHaveBeenCalledWith([BackgroundJobType.EXPORT]);
    runner.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(workers.runNextQueuedJob).toHaveBeenCalledTimes(1);
  });
});
