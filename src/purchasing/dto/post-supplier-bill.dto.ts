import { IsISO8601, IsOptional, IsString, MaxLength } from 'class-validator';

export class PostSupplierBillDto {
  @IsOptional()
  @IsISO8601()
  postedAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
