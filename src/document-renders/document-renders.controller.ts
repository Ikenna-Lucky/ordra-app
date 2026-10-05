import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { DocumentRendersService } from './document-renders.service';
import { CreateDocumentTemplateDto } from './dto/create-document-template.dto';
import { RequestDocumentRenderDto } from './dto/request-document-render.dto';
import { UpdateDocumentTemplateDto } from './dto/update-document-template.dto';

@UseGuards(AccessGuard)
@Controller('document-renders')
export class DocumentRendersController {
  constructor(private readonly documentRenders: DocumentRendersService) {}

  @Get()
  @RequirePermission('documents.manage')
  listDocumentRenders(@Req() request: Request) {
    return this.documentRenders.listDocumentRenders(tenantContextFromRequest(request));
  }

  @Get('templates/list')
  @RequirePermission('documents.manage')
  listDocumentTemplates(@Req() request: Request) {
    return this.documentRenders.listDocumentTemplates(tenantContextFromRequest(request));
  }

  @Post('templates')
  @RequirePermission('documents.manage')
  createDocumentTemplate(@Req() request: Request, @Body() dto: CreateDocumentTemplateDto) {
    return this.documentRenders.createDocumentTemplate(tenantContextFromRequest(request), dto);
  }

  @Patch('templates/:templateId')
  @RequirePermission('documents.manage')
  updateDocumentTemplate(
    @Req() request: Request,
    @Param('templateId') templateId: string,
    @Body() dto: UpdateDocumentTemplateDto,
  ) {
    return this.documentRenders.updateDocumentTemplate(
      tenantContextFromRequest(request),
      templateId,
      dto,
    );
  }

  @Post('templates/:templateId/archive')
  @RequirePermission('documents.manage')
  archiveDocumentTemplate(@Req() request: Request, @Param('templateId') templateId: string) {
    return this.documentRenders.archiveDocumentTemplate(
      tenantContextFromRequest(request),
      templateId,
    );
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
