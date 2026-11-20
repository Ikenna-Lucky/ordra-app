import { ArrayUnique, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';
import { OrdraPermissionKey } from '../permissions';

export class CreateRoleDto {
  @IsString()
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissionKeys?: OrdraPermissionKey[];
}
