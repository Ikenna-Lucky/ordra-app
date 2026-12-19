import { MAX_MONEY_MINOR } from '../../common/money';
import { ProductType } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class CreateProductDto {
  @IsString()
  @MaxLength(80)
  sku!: string;

  @IsString()
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsUUID()
  baseUnitId!: string;

  @IsOptional()
  @IsEnum(ProductType)
  productType?: ProductType;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_MINOR)
  sellingPriceMinor?: number;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currencyCode?: string;

  @IsOptional()
  @Min(0)
  reorderLevel?: number;
}
