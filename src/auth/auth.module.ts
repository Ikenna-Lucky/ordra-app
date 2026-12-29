import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { PasswordService } from './password.service';
import { SessionTokenService } from './session-token.service';
import { SubscriptionAccessService } from './subscription-access.service';
import { LoginThrottleGuard } from './login-throttle.guard';

@Module({
  imports: [AuditModule],
  controllers: [AuthController],
  providers: [
    LoginThrottleGuard,
    PasswordResetService,
    AuthService,
    AuthGuard,
    PasswordService,
    SessionTokenService,
    SubscriptionAccessService,
  ],
  exports: [
    LoginThrottleGuard,
    AuthService,
    AuthGuard,
    PasswordService,
    SessionTokenService,
    SubscriptionAccessService,
  ],
})
export class AuthModule {}
