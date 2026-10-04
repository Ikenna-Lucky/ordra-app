import { BankReconciliationMatchedEntityType } from '@prisma/client';
import { IsEnum, IsInt, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class MatchBankStatementLineDto {
  @IsEnum(BankReconciliationMatchedEntityType)
  matchedEntityType!: BankReconciliationMatchedEntityType;

  @IsUUID()
  matchedEntityId!: string;

  @IsInt()
  @Min(1)
  @Max(999999999999)
  amountMinor!: number;

  @IsString()
  @MaxLength(500)
  note!: string;
}
