import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { AuditController } from './audit.controller';
import { AuditModule } from './audit.module';

@Module({
  imports: [AccessModule, AuthModule, AuditModule],
  controllers: [AuditController],
})
export class AuditEventsModule {}
