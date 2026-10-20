import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { StorageModule } from '../storage/storage.module';
import { WorkersModule } from '../workers/workers.module';
import { ExportsController } from './exports.controller';
import { ExportWorkerService } from './export-worker.service';
import { ExportRunnerService } from './export-runner.service';
import { ExportsService } from './exports.service';
import { TenantRecordsExportService } from './tenant-records-export.service';

@Module({
  imports: [DatabaseModule, AuthModule, AccessModule, WorkersModule, StorageModule],
  controllers: [ExportsController],
  providers: [ExportsService, ExportWorkerService, ExportRunnerService, TenantRecordsExportService],
  exports: [ExportsService],
})
export class ExportsModule {}
