import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { FilesService } from './files.service';

@UseGuards(AccessGuard)
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Get(':fileId/download-url')
  @RequirePermission('files.read')
  createDownloadUrl(@Req() request: Request, @Param('fileId') fileId: string) {
    return this.files.createDownloadUrl(tenantContextFromRequest(request), fileId);
  }
}
