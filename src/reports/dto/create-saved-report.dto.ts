import { SavedReportKey } from '@prisma/client';
import { IsBoolean, IsEnum, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateSavedReportDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsEnum(SavedReportKey)
  reportKey!: SavedReportKey;

  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  isShared?: boolean;
}
