import { IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class GenerateCreditNoteDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsUUID()
  invoiceId!: string;

  @IsOptional()
  @IsISO8601()
  creditNoteDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
