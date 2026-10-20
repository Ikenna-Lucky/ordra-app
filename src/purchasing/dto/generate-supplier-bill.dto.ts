import { IsISO8601, IsOptional, IsString, MaxLength } from 'class-validator';

export class GenerateSupplierBillDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  supplierInvoiceReference?: string;

  @IsOptional()
  @IsISO8601()
  billDate?: string;

  @IsOptional()
  @IsISO8601()
  dueDate?: string;
}
