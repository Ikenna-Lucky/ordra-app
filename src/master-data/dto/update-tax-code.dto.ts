import { IsBoolean } from 'class-validator';

export class UpdateTaxCodeDto {
  @IsBoolean()
  isActive!: boolean;
}
