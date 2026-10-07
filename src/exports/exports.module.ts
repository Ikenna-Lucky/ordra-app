import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { WorkersModule } from '../workers/workers.module';
import { ExportsController } from './exports.controller';
import { ExportWorkerService } from './export-worker.service';
import { ExportsService } from './exports.service';

@Module({
  imports: [DatabaseModule, AuthModule, AccessModule, WorkersModule],
  controllers: [ExportsController],
  providers: [ExportsService, ExportWorkerService],
})
export class ExportsModule {}
