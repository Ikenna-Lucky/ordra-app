import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { ExportsController } from './exports.controller';
import { ExportsService } from './exports.service';

@Module({
  imports: [DatabaseModule, AuthModule, AccessModule],
  controllers: [ExportsController],
  providers: [ExportsService],
})
export class ExportsModule {}
