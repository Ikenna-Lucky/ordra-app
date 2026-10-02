import { SetMetadata } from '@nestjs/common';
import { OrdraPermissionKey } from '../../access/permissions';

export const REQUIRED_PERMISSION_KEY = 'ordra:required-permission';

export const RequirePermission = (permission: OrdraPermissionKey) =>
  SetMetadata(REQUIRED_PERMISSION_KEY, permission);
