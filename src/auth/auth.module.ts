import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { SessionTokenService } from './session-token.service';
import { SubscriptionAccessService } from './subscription-access.service';

@Module({
  imports: [AuditModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthGuard,
    PasswordService,
    SessionTokenService,
    SubscriptionAccessService,
  ],
  exports: [
    AuthService,
    AuthGuard,
    PasswordService,
    SessionTokenService,
    SubscriptionAccessService,
  ],
})
export class AuthModule {}
