import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { RequestExportDto } from './dto/request-export.dto';
import { ExportsService } from './exports.service';

@UseGuards(AccessGuard)
@Controller('exports')
export class ExportsController {
  constructor(private readonly exportsService: ExportsService) {}

  @Get()
  @RequirePermission('exports.manage')
  listExportJobs(@Req() request: Request) {
    return this.exportsService.listExportJobs(tenantContextFromRequest(request));
  }

  @Get(':exportJobId')
  @RequirePermission('exports.manage')
  getExportJob(@Req() request: Request, @Param('exportJobId') exportJobId: string) {
    return this.exportsService.getExportJob(tenantContextFromRequest(request), exportJobId);
  }

  @Post()
  @RequirePermission('exports.manage')
  requestExport(@Req() request: Request, @Body() dto: RequestExportDto) {
    return this.exportsService.requestExport(tenantContextFromRequest(request), dto);
  }
}
