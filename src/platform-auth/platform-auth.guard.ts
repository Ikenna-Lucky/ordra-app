import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { PlatformAuthService } from './platform-auth.service';
import { PlatformAuthenticatedRequest } from './platform-auth.types';

@Injectable()
export class PlatformAuthGuard implements CanActivate {
  constructor(private readonly platformAuth: PlatformAuthService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<PlatformAuthenticatedRequest>();
    const session = await this.platformAuth.findActiveSessionFromAuthorizationHeader(
      request.headers.authorization,
    );

    if (!session) {
      throw new UnauthorizedException('A valid platform bearer session is required.');
    }

    request.platformAuth = {
      platformSessionId: session.id,
      platformOperatorId: session.operatorId,
      email: session.operator.email,
      displayName: session.operator.displayName,
      role: session.operator.role,
    };

    return true;
  }
}
