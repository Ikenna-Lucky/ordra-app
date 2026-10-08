import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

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

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  adminPassword!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{2,20}$/)
  marketCode?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  countryCode?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  baseCurrency?: string;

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
