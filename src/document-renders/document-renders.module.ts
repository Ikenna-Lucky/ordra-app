import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { DocumentRendersController } from './document-renders.controller';
import { DocumentRendersService } from './document-renders.service';

@Module({
  imports: [AccessModule, AuthModule, DatabaseModule],
  controllers: [DocumentRendersController],
  providers: [DocumentRendersService],
})
export class DocumentRendersModule {}
