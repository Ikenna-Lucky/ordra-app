import { MAX_MONEY_MINOR } from '../../common/money';
import { ProductType } from '@prisma/client';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { allowedProductTypes, productTypeMessage } from './product-types';

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  sku?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  baseUnitId?: string;

  @IsOptional()
  @IsIn(allowedProductTypes, { message: productTypeMessage })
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
