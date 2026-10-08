import {
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class UpdateTenantMarketSettingsDto {
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{2,20}$/)
  marketCode?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  countryCode?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  baseCurrency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  timezone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(35)
  locale?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  taxLabel?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  supportedCurrencyCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabledPaymentProviders?: string[];

  @IsOptional()
  @IsObject()
  invoiceCompliance?: Record<string, unknown>;
}
