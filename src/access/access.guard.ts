import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AuthService } from '../auth/auth.service';
import { AuthenticatedRequest } from '../auth/auth.types';
import { SubscriptionAccessService } from '../auth/subscription-access.service';
import { ALLOW_SUBSCRIPTION_PAYMENT_ACTION_KEY } from '../common/decorators/allow-subscription-payment-action.decorator';
import { REQUIRED_PERMISSION_KEY } from '../common/decorators/require-permission.decorator';
import { OrdraPermissionKey } from './permissions';
import { ALL_LOCATIONS_KEY } from '../common/decorators/require-all-locations.decorator';
import { assertAllLocations, membershipLocationAccess } from '../tenancy/location-access';

const TENANT_WIDE_PERMISSIONS = new Set<string>([
  'tenant.structure.manage',
  'identity.members.manage',
  'access.roles.manage',
  'audit.events.read',
  'documents.manage',
  'email.dispatch.manage',
  'operations.jobs.read',
  'operations.usage.read',
  'operations.data_export.manage',
  'operations.support_access.manage',
  'operations.retention.manage',
  'reports.read',
  'reports.manage',
  'exports.manage',
  'files.read',
]);

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly subscriptionAccess: SubscriptionAccessService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const requiredPermission = this.reflector.getAllAndOverride<OrdraPermissionKey>(
      REQUIRED_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermission) {
      throw new ForbiddenException('Access policy is not configured for this operation.');
    }

    const request = context.switchToHttp().getRequest<Request>() as AuthenticatedRequest;
    const session = await this.auth.findActiveSessionFromAuthorizationHeader(
      request.headers.authorization,
    );

    if (!session) {
      throw new UnauthorizedException('A valid bearer session is required.');
    }

    const allowSubscriptionPaymentAction = this.reflector.getAllAndOverride<boolean>(
      ALLOW_SUBSCRIPTION_PAYMENT_ACTION_KEY,
      [context.getHandler(), context.getClass()],
    );

    this.subscriptionAccess.assertHttpMethodAllowed(session, request.method, {
      allowSubscriptionPaymentAction,
    });

    request.auth = {
      sessionId: session.id,
      tenantId: session.tenantId,
      userId: session.userId,
      membershipId: session.membershipId,
      locationAccess: membershipLocationAccess(session.tenantId, session.membership),
    };

    const hasPermission = session.membership.roles.some(
      ({ role }) =>
        role.tenantId === session.tenantId &&
        role.permissions.some(({ permission }) => permission.key === requiredPermission),
    );

    if (!hasPermission) {
      throw new ForbiddenException(`Missing required permission: ${requiredPermission}`);
    }

    const allLocationsRequired = this.reflector.getAllAndOverride<boolean>(ALL_LOCATIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (
      allLocationsRequired === true ||
      (allLocationsRequired !== false && TENANT_WIDE_PERMISSIONS.has(requiredPermission))
    ) {
      assertAllLocations(request.auth);
    }

    return true;
  }
}
