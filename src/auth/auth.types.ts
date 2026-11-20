import { Request } from 'express';
import { LocationAccess } from '../tenancy/location-access';

export type AuthenticatedUserContext = {
  sessionId: string;
  tenantId: string;
  userId: string;
  membershipId: string;
  locationAccess?: LocationAccess;
};

export type AuthenticatedRequest = Request & {
  auth?: AuthenticatedUserContext;
};
