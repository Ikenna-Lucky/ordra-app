import { IsString, MaxLength } from 'class-validator';

export class ReverseBankReconciliationMatchDto {
  @IsString()
  @MaxLength(500)
  reason!: string;
}
