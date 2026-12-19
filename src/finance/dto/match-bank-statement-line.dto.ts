import { MAX_MONEY_MINOR } from '../../common/money';
import { BankReconciliationMatchedEntityType } from '@prisma/client';
import { IsEnum, IsInt, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class MatchBankStatementLineDto {
  @IsEnum(BankReconciliationMatchedEntityType)
  matchedEntityType!: BankReconciliationMatchedEntityType;

  @IsUUID()
  matchedEntityId!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_MINOR)
  amountMinor!: number;

  @IsString()
  @MaxLength(500)
  note!: string;
}
