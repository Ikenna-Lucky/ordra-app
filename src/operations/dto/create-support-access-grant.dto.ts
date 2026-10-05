import { IsEmail, IsISO8601, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateSupportAccessGrantDto {
  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  supportOperatorEmail?: string;

  @IsString()
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsObject()
  scope?: Record<string, unknown>;

  @IsISO8601()
  expiresAt!: string;
}
