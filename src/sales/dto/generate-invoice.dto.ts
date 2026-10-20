import { IsISO8601, IsOptional } from 'class-validator';

export class GenerateInvoiceDto {
  @IsOptional()
  @IsISO8601()
  invoiceDate?: string;

  @IsOptional()
  @IsISO8601()
  dueDate?: string;
}
