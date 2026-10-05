import { ExportType } from '@prisma/client';
import { IsEnum, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class RequestExportDto {
  @IsEnum(ExportType)
  exportType!: ExportType;

  @IsString()
  @MaxLength(120)
  subject!: string;

  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;
}
