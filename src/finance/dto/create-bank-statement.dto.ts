import { MAX_MONEY_MINOR } from '../../common/money';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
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
import { BankStatementLineDirection } from '@prisma/client';

export class CreateBankStatementLineDto {
  @IsISO8601()
  transactionDate!: string;

  @IsEnum(BankStatementLineDirection)
  direction!: BankStatementLineDirection;

  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_MINOR)
  amountMinor!: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  externalReference?: string;
}

export class CreateBankStatementDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsUUID()
  bankAccountId!: string;

  @IsISO8601()
  periodStart!: string;

  @IsISO8601()
  periodEnd!: string;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currencyCode?: string;

  @IsOptional()
  @IsInt()
  @Min(-MAX_MONEY_MINOR)
  @Max(MAX_MONEY_MINOR)
  openingBalanceMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(-MAX_MONEY_MINOR)
  @Max(MAX_MONEY_MINOR)
  closingBalanceMinor?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateBankStatementLineDto)
  lines!: CreateBankStatementLineDto[];
}
