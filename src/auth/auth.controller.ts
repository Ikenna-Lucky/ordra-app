import { EndpointPolicy } from '../access/route-policy.guard';
import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest } from './auth.types';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { LoginThrottleGuard } from './login-throttle.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @EndpointPolicy('public')
  @Post('login')
  @UseGuards(LoginThrottleGuard)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() request: AuthenticatedRequest) {
    return this.auth.getCurrentUserContext(request.auth!.sessionId);
  }

  @Post('logout')
  @UseGuards(AuthGuard)
  logout(@Req() request: AuthenticatedRequest) {
    return this.auth.revokeSession(request.auth!.sessionId);
  }
}
