import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreatePriceListDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsString()
  @MaxLength(40)
  code!: string;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currencyCode?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
