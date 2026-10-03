import { CustomerPaymentMethod } from '@prisma/client';
import { IsEnum, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class RecordInvoicePaymentDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsInt()
  @Min(1)
  @Max(999999999999)
  amountMinor!: number;

  @IsOptional()
  @IsISO8601()
  paymentDate?: string;

  @IsOptional()
  @IsEnum(CustomerPaymentMethod)
  method?: CustomerPaymentMethod;

  @IsOptional()
  @IsUUID()
  bankAccountId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
