import { IsDateString, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class CreatePriceListItemDto {
  @IsUUID()
  productId!: string;

  @IsInt()
  @Min(0)
  @Max(999999999999)
  unitPriceMinor!: number;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @IsOptional()
  @IsDateString()
  effectiveTo?: string;
}
