import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { EmailDispatchController } from './email-dispatch.controller';
import { EmailDispatchService } from './email-dispatch.service';
import { GmailModule } from './gmail.module';
import { EmailDispatchWorkerService } from './email-dispatch-worker.service';

@Module({
  imports: [AccessModule, AuthModule, DatabaseModule, GmailModule],
  controllers: [EmailDispatchController],
  providers: [EmailDispatchService, EmailDispatchWorkerService],
})
export class EmailDispatchModule {}
