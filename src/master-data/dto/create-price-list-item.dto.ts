import { MAX_MONEY_MINOR } from '../../common/money';
import { IsDateString, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class CreatePriceListItemDto {
  @IsUUID()
  productId!: string;

  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_MINOR)
  unitPriceMinor!: number;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @IsOptional()
  @IsDateString()
  effectiveTo?: string;
}
