import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateSalesOrderLineDto {
  @IsUUID()
  productId!: string;

  @Min(0.000001)
  @Max(999999999)
  orderedQty!: number;

  @IsOptional()
  @IsUUID()
  unitId?: string;

  @IsInt()
  @Min(0)
  @Max(999999999999)
  unitPriceMinor!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999999999999)
  discountMinor?: number;

  @IsOptional()
  @IsUUID()
  taxCodeId?: string;
}

export class CreateSalesOrderDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsUUID()
  customerId!: string;

  @IsUUID()
  branchId!: string;

  @IsUUID()
  warehouseId!: string;

  @IsOptional()
  @IsISO8601()
  orderDate?: string;

  @IsOptional()
  @IsISO8601()
  dueDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currencyCode?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderLineDto)
  lines!: CreateSalesOrderLineDto[];
}
