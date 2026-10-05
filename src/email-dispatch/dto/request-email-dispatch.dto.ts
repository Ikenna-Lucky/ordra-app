import { IsEmail, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class RequestEmailDispatchDto {
  @IsEmail()
  @MaxLength(320)
  recipientEmail!: string;

  @IsString()
  @MaxLength(160)
  subject!: string;

  @ValidateIf((dto: RequestEmailDispatchDto) => dto.bodyHtml === undefined)
  @IsString()
  bodyText?: string;

  @IsOptional()
  @IsString()
  bodyHtml?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  entityType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  entityId?: string;
}
