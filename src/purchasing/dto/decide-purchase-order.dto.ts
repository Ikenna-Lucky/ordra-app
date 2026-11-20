import { IsOptional, IsString, MaxLength } from 'class-validator';
import { OrderVersionDto } from '../../common/dto/order-version.dto';

export class DecidePurchaseOrderDto extends OrderVersionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  decisionNote?: string;
}
