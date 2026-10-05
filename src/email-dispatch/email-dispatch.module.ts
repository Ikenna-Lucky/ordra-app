import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { EmailDispatchController } from './email-dispatch.controller';
import { EmailDispatchService } from './email-dispatch.service';

@Module({
  imports: [AccessModule, AuthModule, DatabaseModule],
  controllers: [EmailDispatchController],
  providers: [EmailDispatchService],
})
export class EmailDispatchModule {}
