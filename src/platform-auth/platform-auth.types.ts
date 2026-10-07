import { PlatformOperatorRole } from '@prisma/client';
import { Request } from 'express';

export type PlatformAuthenticatedContext = {
  platformSessionId: string;
  platformOperatorId: string;
  email: string;
  displayName: string;
  role: PlatformOperatorRole;
};

export type PlatformAuthenticatedRequest = Request & {
  platformAuth?: PlatformAuthenticatedContext;
};
