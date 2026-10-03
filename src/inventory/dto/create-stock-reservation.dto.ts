import { IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class CreateStockReservationDto {
  @IsUUID()
  productId!: string;

  @IsUUID()
  warehouseId!: string;

  @Min(0.000001)
  @Max(999999999)
  quantity!: number;

  @IsString()
  @MaxLength(80)
  sourceType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sourceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sourceLineId?: string;
}
