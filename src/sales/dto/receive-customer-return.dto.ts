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

export class ReceiveCustomerReturnLineDto {
  @IsUUID()
  returnLineId!: string;

  @Min(0.000001)
  @Max(999999999)
  receivedQty!: number;

  @Min(0)
  @Max(999999999)
  restockQty!: number;

  @Min(0)
  @Max(999999999)
  writeOffQty!: number;
}

export class ReceiveCustomerReturnDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReceiveCustomerReturnLineDto)
  lines!: ReceiveCustomerReturnLineDto[];
}
