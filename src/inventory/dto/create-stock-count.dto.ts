import { ArrayMinSize, IsArray, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateStockCountDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsUUID()
  warehouseId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  productIds!: string[];
}
