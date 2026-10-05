import { IsString, MaxLength } from 'class-validator';

export class RevokeSupportAccessGrantDto {
  @IsString()
  @MaxLength(500)
  reason!: string;
}
