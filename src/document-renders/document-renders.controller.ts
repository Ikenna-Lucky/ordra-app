import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { DocumentRendersService } from './document-renders.service';
import { RequestDocumentRenderDto } from './dto/request-document-render.dto';

@UseGuards(AccessGuard)
@Controller('document-renders')
export class DocumentRendersController {
  constructor(private readonly documentRenders: DocumentRendersService) {}

  @Get()
  @RequirePermission('documents.manage')
  listDocumentRenders(@Req() request: Request) {
    return this.documentRenders.listDocumentRenders(tenantContextFromRequest(request));
  }

  @Get(':renderId')
  @RequirePermission('documents.manage')
  getDocumentRender(@Req() request: Request, @Param('renderId') renderId: string) {
    return this.documentRenders.getDocumentRender(tenantContextFromRequest(request), renderId);
  }

  @Post()
  @RequirePermission('documents.manage')
  requestDocumentRender(@Req() request: Request, @Body() dto: RequestDocumentRenderDto) {
    return this.documentRenders.requestDocumentRender(tenantContextFromRequest(request), dto);
  }
}
