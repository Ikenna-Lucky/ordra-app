import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { DocumentRendersController } from './document-renders.controller';
import { DocumentRendersService } from './document-renders.service';
import { DocumentRenderWorkerService } from './document-render-worker.service';
import { StorageModule } from '../storage/storage.module';
import { WorkersModule } from '../workers/workers.module';

@Module({
  imports: [AccessModule, AuthModule, DatabaseModule, StorageModule, WorkersModule],
  controllers: [DocumentRendersController],
  providers: [DocumentRendersService, DocumentRenderWorkerService],
})
export class DocumentRendersModule {}
