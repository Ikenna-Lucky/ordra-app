import { TenantSubscriptionStatus } from '@prisma/client';
import { IsEnum, IsISO8601, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ChangeSubscriptionStatusDto {
  @IsEnum(TenantSubscriptionStatus)
  status!: TenantSubscriptionStatus;

  @IsOptional()
  @IsISO8601()
  graceUntil?: string;

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
