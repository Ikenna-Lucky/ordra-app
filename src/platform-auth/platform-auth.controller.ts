import { EndpointPolicy } from '../access/route-policy.guard';
import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { PlatformLoginDto } from './dto/platform-login.dto';
import { LoginThrottleGuard } from '../auth/login-throttle.guard';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformAuthService } from './platform-auth.service';
import { PlatformAuthenticatedRequest } from './platform-auth.types';

@Controller('platform/auth')
export class PlatformAuthController {
  constructor(private readonly platformAuth: PlatformAuthService) {}

  @EndpointPolicy('public')
  @Post('login')
  @UseGuards(LoginThrottleGuard)
  login(@Body() dto: PlatformLoginDto) {
    return this.platformAuth.login(dto);
  }

  @Get('me')
  @UseGuards(PlatformAuthGuard)
  me(@Req() request: PlatformAuthenticatedRequest) {
    return request.platformAuth;
  }

  @Post('logout')
  @UseGuards(PlatformAuthGuard)
  logout(@Req() request: PlatformAuthenticatedRequest) {
    return this.platformAuth.revokeSession(request.platformAuth!.platformSessionId);
  }
}
