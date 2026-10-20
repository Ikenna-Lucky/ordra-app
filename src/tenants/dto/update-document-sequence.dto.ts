import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

export class UpdateDocumentSequenceDto {
  @IsOptional()
  @Matches(/^[A-Z0-9][A-Z0-9-]{0,19}$/)
  prefix?: string;

  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(12)
  padding?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  nextValue?: number;
}
