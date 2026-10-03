import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateCustomerReturnLineDto {
  @IsUUID()
  dispatchLineId!: string;

  @Min(0.000001)
  @Max(999999999)
  requestedQty!: number;
}

export class CreateCustomerReturnDto {
  @IsString()
  @MaxLength(80)
  reference!: string;

  @IsUUID()
  dispatchId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateCustomerReturnLineDto)
  lines!: CreateCustomerReturnLineDto[];
}
