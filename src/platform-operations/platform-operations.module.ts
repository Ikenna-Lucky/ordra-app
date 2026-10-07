import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { PlatformSubscriptionsController } from './platform-subscriptions.controller';
import { PlatformSubscriptionsService } from './platform-subscriptions.service';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformTenantsService } from './platform-tenants.service';

@Module({
  imports: [DatabaseModule, PlatformAuthModule],
  controllers: [PlatformTenantsController, PlatformSubscriptionsController],
  providers: [PlatformTenantsService, PlatformSubscriptionsService],
})
export class PlatformOperationsModule {}
