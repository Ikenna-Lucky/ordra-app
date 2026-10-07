import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { PlatformAuthController } from './platform-auth.controller';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformAuthService } from './platform-auth.service';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [PlatformAuthController],
  providers: [PlatformAuthService, PlatformAuthGuard],
  exports: [PlatformAuthService, PlatformAuthGuard],
})
export class PlatformAuthModule {}
