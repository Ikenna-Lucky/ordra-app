import { IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class ReleaseStockReservationDto {
  @IsOptional()
  @Min(0.000001)
  @Max(999999999)
  quantity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}
