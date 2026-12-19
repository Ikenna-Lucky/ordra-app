import { IsOptional, IsString, MaxLength } from 'class-validator';

export class DecidePurchaseOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  decisionNote?: string;
}
