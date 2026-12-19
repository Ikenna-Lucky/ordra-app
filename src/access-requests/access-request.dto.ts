import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export class CreateAccessRequestDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) ownerName?: string;
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) company!: string;
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
  @IsIn(['US', 'GB', 'EU', 'NG', 'OTHER']) market!: string;
  @IsIn(['ONE', 'TWO_TO_FIVE', 'SIX_PLUS', 'MULTI_MARKET']) locations!: string;
  @IsOptional() @IsIn(['SINGLE', 'MULTIPLE', 'WAREHOUSE_AND_SHOP', 'NONE']) stockSetup?: string;
  @IsOptional() @IsIn(['SALES', 'PURCHASING', 'FINANCE', 'INVENTORY']) firstWorkflow?: string;
}
export class ApproveAccessRequestDto {
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(80) tenantSlug!: string;
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) ownerName!: string;
  @IsString() @Matches(/^[A-Z]{2}$/) countryCode!: string;
}
export class AcceptInvitationDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/) token!: string;
  @IsString() @MinLength(12) @MaxLength(128) password!: string;
}
