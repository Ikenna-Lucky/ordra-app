import { IsObject, IsOptional } from 'class-validator';

export class RequestReportSnapshotDto {
  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;
}
