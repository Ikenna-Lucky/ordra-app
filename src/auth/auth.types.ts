import { Request } from 'express';

export type AuthenticatedUserContext = {
  sessionId: string;
  tenantId: string;
  userId: string;
  membershipId: string;
};

export type AuthenticatedRequest = Request & {
  auth?: AuthenticatedUserContext;
};
