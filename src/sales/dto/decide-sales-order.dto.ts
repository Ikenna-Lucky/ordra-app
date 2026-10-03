import { IsOptional, IsString, MaxLength } from 'class-validator';

export class DecideSalesOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  decisionNote?: string;
}
