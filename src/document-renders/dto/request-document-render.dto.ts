import { DocumentRenderEntityType } from '@prisma/client';
import { IsEnum, IsString, IsUUID } from 'class-validator';

export class RequestDocumentRenderDto {
  @IsEnum(DocumentRenderEntityType)
  entityType!: DocumentRenderEntityType;

  @IsString()
  @IsUUID()
  entityId!: string;
}
