import { IsUUID } from 'class-validator';

export class SetPostingAccountDto {
  @IsUUID()
  accountId!: string;
}
