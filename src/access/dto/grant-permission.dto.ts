import { IsString } from 'class-validator';
import { OrdraPermissionKey } from '../permissions';

export class GrantPermissionDto {
  @IsString()
  permissionKey!: OrdraPermissionKey;
}
