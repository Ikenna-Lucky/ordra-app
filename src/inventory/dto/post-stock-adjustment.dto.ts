import { MAX_MONEY_MINOR } from '../../common/money';
import { StockMovementType } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class PostStockAdjustmentDto {
  @IsUUID()
  productId!: string;

  @IsUUID()
  warehouseId!: string;

  @Min(-999999999)
  @Max(999999999)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 6 })
  quantityDelta!: number;

  @IsOptional()
  @IsEnum(StockMovementType)
  movementType?: StockMovementType;

  @IsOptional()
  @IsInt()
  @Min(-MAX_MONEY_MINOR)
  @Max(MAX_MONEY_MINOR)
  costDeltaMinor?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sourceType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sourceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}
