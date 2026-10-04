import { IsISO8601, IsString, MaxLength } from 'class-validator';

export class CreateAccountingPeriodDto {
  @IsString()
  @MaxLength(80)
  name!: string;

  @IsISO8601()
  periodStart!: string;

  @IsISO8601()
  periodEnd!: string;
}
