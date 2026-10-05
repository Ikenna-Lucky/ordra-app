import { TenantRetentionSubject } from '@prisma/client';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class UpsertRetentionPolicyDto {
  @IsEnum(TenantRetentionSubject)
  subject!: TenantRetentionSubject;

  @IsInt()
  @Min(30)
  @Max(3650)
  retainForDays!: number;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  legalHold?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
