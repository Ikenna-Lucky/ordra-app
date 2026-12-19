import { MAX_MONEY_MINOR } from '../../common/money';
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

export class CreateManualJournalLineDto {
  @IsUUID()
  accountId!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_MINOR)
  debitMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_MINOR)
  creditMinor?: number;

  @IsOptional()
  @IsUUID()
  partnerId?: string;

  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  memo?: string;
}

export class CreateManualJournalDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsISO8601()
  journalDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  memo?: string;

  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => CreateManualJournalLineDto)
  lines!: CreateManualJournalLineDto[];
}
