import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class CreateAccountingYearDto {
  // Only needed the first time. After that, the new months follow the last period.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  startMonth?: number;
}
