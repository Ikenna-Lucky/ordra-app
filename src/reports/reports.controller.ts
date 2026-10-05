import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreateSavedReportDto } from './dto/create-saved-report.dto';
import { RequestReportSnapshotDto } from './dto/request-report-snapshot.dto';
import { UpdateSavedReportDto } from './dto/update-saved-report.dto';
import { ReportsService } from './reports.service';

@UseGuards(AccessGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('saved')
  @RequirePermission('reports.read')
  listSavedReports(@Req() request: Request) {
    return this.reports.listSavedReports(tenantContextFromRequest(request));
  }

  @Get('saved/:savedReportId')
  @RequirePermission('reports.read')
  getSavedReport(@Req() request: Request, @Param('savedReportId') savedReportId: string) {
    return this.reports.getSavedReport(tenantContextFromRequest(request), savedReportId);
  }

  @Post('saved')
  @RequirePermission('reports.manage')
  createSavedReport(@Req() request: Request, @Body() dto: CreateSavedReportDto) {
    return this.reports.createSavedReport(tenantContextFromRequest(request), dto);
  }

  @Patch('saved/:savedReportId')
  @RequirePermission('reports.manage')
  updateSavedReport(
    @Req() request: Request,
    @Param('savedReportId') savedReportId: string,
    @Body() dto: UpdateSavedReportDto,
  ) {
    return this.reports.updateSavedReport(
      tenantContextFromRequest(request),
      savedReportId,
      dto,
    );
  }

  @Post('saved/:savedReportId/archive')
  @RequirePermission('reports.manage')
  archiveSavedReport(@Req() request: Request, @Param('savedReportId') savedReportId: string) {
    return this.reports.archiveSavedReport(tenantContextFromRequest(request), savedReportId);
  }

  @Get('saved/:savedReportId/snapshots')
  @RequirePermission('reports.read')
  listReportSnapshots(@Req() request: Request, @Param('savedReportId') savedReportId: string) {
    return this.reports.listReportSnapshots(tenantContextFromRequest(request), savedReportId);
  }

  @Post('saved/:savedReportId/snapshots')
  @RequirePermission('reports.manage')
  requestReportSnapshot(
    @Req() request: Request,
    @Param('savedReportId') savedReportId: string,
    @Body() dto: RequestReportSnapshotDto,
  ) {
    return this.reports.requestReportSnapshot(
      tenantContextFromRequest(request),
      savedReportId,
      dto,
    );
  }

  @Get('snapshots/:snapshotId')
  @RequirePermission('reports.read')
  getReportSnapshot(@Req() request: Request, @Param('snapshotId') snapshotId: string) {
    return this.reports.getReportSnapshot(tenantContextFromRequest(request), snapshotId);
  }
}
