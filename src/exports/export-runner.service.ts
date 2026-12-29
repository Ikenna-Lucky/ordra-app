import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BackgroundJobType } from '@prisma/client';
import { WorkersService } from '../workers/workers.service';
import { ExportWorkerService } from './export-worker.service';

@Injectable()
export class ExportRunnerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExportRunnerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly workers: WorkersService,
    private readonly exports: ExportWorkerService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.drainQueuedExports(), 5_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async drainQueuedExports() {
    if (this.running) return;
    this.running = true;
    try {
      await this.exports.failInterruptedExports();
      for (let processed = 0; processed < 10; processed += 1) {
        const result = await this.workers.runNextQueuedJob([BackgroundJobType.EXPORT]);
        if (!result.processed) break;
      }
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : 'Export queue polling failed.');
    } finally {
      this.running = false;
    }
  }
}
