import { IsISO8601, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReverseJournalDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsOptional()
  @IsISO8601()
  reversalDate?: string;

  @IsString()
  @MaxLength(500)
  reason!: string;
}
