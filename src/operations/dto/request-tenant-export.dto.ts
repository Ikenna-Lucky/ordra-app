import { IsBoolean, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class RequestTenantExportDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsOptional()
  @IsBoolean()
  includeFiles?: boolean;

  @IsOptional()
  @IsObject()
  scope?: Record<string, unknown>;
}
