import { IsISO8601, IsOptional, IsString, MaxLength } from 'class-validator';

export class GenerateInvoiceDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsOptional()
  @IsISO8601()
  invoiceDate?: string;

  @IsOptional()
  @IsISO8601()
  dueDate?: string;
}
