import { IsEmail, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class ProvisionTenantDto {
  @IsString()
  @MaxLength(120)
  tenantName!: string;

  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  tenantSlug!: string;

  @IsEmail()
  adminEmail!: string;

  @IsString()
  @MaxLength(120)
  adminDisplayName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  branchName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  branchCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  warehouseName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  warehouseCode?: string;
}
