import { IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class RecordStockCountLineDto {
  @Min(0)
  @Max(999999999)
  physicalQty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}
