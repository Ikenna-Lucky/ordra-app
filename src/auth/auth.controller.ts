import { EndpointPolicy } from '../access/route-policy.guard';
import { AccessRequestThrottleGuard } from '../access-requests/access-request-throttle.guard';
import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest } from './auth.types';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordThrottleGuard } from './change-password-throttle.guard';
import { ChangePasswordDto, ForgotPasswordDto, ResetPasswordDto } from './dto/password-reset.dto';
import { LoginThrottleGuard } from './login-throttle.guard';
import { PasswordResetService } from './password-reset.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passwordResets: PasswordResetService,
  ) {}

  @EndpointPolicy('public')
  @Post('login')
  @UseGuards(LoginThrottleGuard)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @EndpointPolicy('public')
  @Post('forgot-password')
  @HttpCode(200)
  @UseGuards(AccessRequestThrottleGuard)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.passwordResets.request(dto.email);
  }

  @EndpointPolicy('public')
  @Post('reset-password')
  @HttpCode(200)
  @UseGuards(AccessRequestThrottleGuard)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.passwordResets.reset(dto.token, dto.password);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() request: AuthenticatedRequest) {
    return this.auth.getCurrentUserContext(request.auth!.sessionId);
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(AuthGuard, ChangePasswordThrottleGuard)
  changePassword(@Req() request: AuthenticatedRequest, @Body() dto: ChangePasswordDto) {
    return this.passwordResets.change(request.auth!, dto.currentPassword, dto.newPassword);
  }

  @Post('logout')
  @UseGuards(AuthGuard)
  logout(@Req() request: AuthenticatedRequest) {
    return this.auth.revokeSession(request.auth!.sessionId);
  }
}
