import { IsString, MaxLength, MinLength } from 'class-validator';

export class ChangeSubscriptionPlanDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  planCode!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
