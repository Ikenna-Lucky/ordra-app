import { IsISO8601, IsOptional } from 'class-validator';

export class LedgerReportQueryDto {
  @IsOptional()
  @IsISO8601()
  startDate?: string;

  @IsOptional()
  @IsISO8601()
  endDate?: string;

  @IsOptional()
  @IsISO8601()
  asOfDate?: string;
}
