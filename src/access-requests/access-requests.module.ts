import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { TenantsModule } from '../tenants/tenants.module';
import {
  AccessRequestsController,
  AccessRequestReviewController,
} from './access-requests.controller';
import { AccessRequestsService } from './access-requests.service';
import { GmailDeliveryService } from './gmail-delivery.service';
import { AccessRequestThrottleGuard } from './access-request-throttle.guard';
@Module({
  imports: [AuthModule, PlatformAuthModule, TenantsModule],
  controllers: [AccessRequestsController, AccessRequestReviewController],
  providers: [AccessRequestsService, GmailDeliveryService, AccessRequestThrottleGuard],
})
export class AccessRequestsModule {}
