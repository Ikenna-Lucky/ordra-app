import { SetMetadata } from '@nestjs/common';
import { PlatformOperatorRole } from '@prisma/client';

export const REQUIRED_PLATFORM_ROLES_KEY = 'ordra:required-platform-roles';

export const RequirePlatformRole = (...roles: PlatformOperatorRole[]) =>
  SetMetadata(REQUIRED_PLATFORM_ROLES_KEY, roles);
