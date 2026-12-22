import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { IdentityController } from './identity.controller';
import { IdentityService } from './identity.service';
import { MemberInvitationsService } from './member-invitations.service';
import { MemberInvitationsController } from './member-invitations.controller';
import { AccessRequestThrottleGuard } from '../access-requests/access-request-throttle.guard';

@Module({
  imports: [AccessModule, AuthModule],
  controllers: [IdentityController, MemberInvitationsController],
  providers: [IdentityService, MemberInvitationsService, AccessRequestThrottleGuard],
  exports: [IdentityService],
})
export class IdentityModule {}
