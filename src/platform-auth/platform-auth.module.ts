import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { PlatformAuthController } from './platform-auth.controller';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformAuthService } from './platform-auth.service';
import { PlatformRoleGuard } from './platform-role.guard';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [PlatformAuthController],
  providers: [PlatformAuthService, PlatformAuthGuard, PlatformRoleGuard],
  exports: [PlatformAuthService, PlatformAuthGuard, PlatformRoleGuard],
})
export class PlatformAuthModule {}
