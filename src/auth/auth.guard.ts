import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { AuthenticatedRequest } from './auth.types';
import { SubscriptionAccessService } from './subscription-access.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly subscriptionAccess: SubscriptionAccessService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>() as AuthenticatedRequest;
    const session = await this.auth.findActiveSessionFromAuthorizationHeader(
      request.headers.authorization,
    );

    if (!session) {
      throw new UnauthorizedException('A valid bearer session is required.');
    }

    this.subscriptionAccess.assertSessionIsUsable(session);

    request.auth = {
      sessionId: session.id,
      tenantId: session.tenantId,
      userId: session.userId,
      membershipId: session.membershipId,
    };

    return true;
  }
}
