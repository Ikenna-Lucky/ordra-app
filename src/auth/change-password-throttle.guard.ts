import { Injectable } from '@nestjs/common';
import { AccessRequestThrottleGuard } from '../access-requests/access-request-throttle.guard';
import { AuthenticatedRequest } from './auth.types';

// Counts tries for each person, so nobody can keep guessing the current password.
@Injectable()
export class ChangePasswordThrottleGuard extends AccessRequestThrottleGuard {
  protected who(request: AuthenticatedRequest) {
    return `change-password:${request.auth!.userId}`;
  }
}
