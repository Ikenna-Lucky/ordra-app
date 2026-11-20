import { PostingRequest } from '../idempotency/posting-request';
import { Request } from 'express';
import { LocationAccess } from '../tenancy/location-access';

export type AuthenticatedUserContext = {
  sessionId: string;
  tenantId: string;
  userId: string;
  membershipId: string;
  locationAccess?: LocationAccess;
  postingRequest?: PostingRequest;
};

export type AuthenticatedRequest = Request & {
  auth?: AuthenticatedUserContext;
};
