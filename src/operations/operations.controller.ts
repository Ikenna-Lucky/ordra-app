import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { BackgroundJobQueryDto } from './dto/background-job-query.dto';
import { OperationsService } from './operations.service';

@UseGuards(AccessGuard)
@Controller('operations')
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  @Get('usage-summary')
  @RequirePermission('operations.usage.read')
  getUsageSummary(@Req() request: Request) {
    return this.operations.getUsageSummary(tenantContextFromRequest(request));
  }

  @Get('jobs')
  @RequirePermission('operations.jobs.read')
  listBackgroundJobs(@Req() request: Request, @Query() query: BackgroundJobQueryDto) {
    return this.operations.listBackgroundJobs(tenantContextFromRequest(request), query);
  }

  @Get('jobs/:jobId')
  @RequirePermission('operations.jobs.read')
  getBackgroundJob(@Req() request: Request, @Param('jobId') jobId: string) {
    return this.operations.getBackgroundJob(tenantContextFromRequest(request), jobId);
  }

  @Get('subscription/current')
  @RequirePermission('operations.billing.read')
  getCurrentSubscription(@Req() request: Request) {
    return this.operations.getCurrentSubscription(tenantContextFromRequest(request));
  }

  @Get('subscription/invoices')
  @RequirePermission('operations.billing.read')
  listPlatformInvoices(@Req() request: Request) {
    return this.operations.listPlatformInvoices(tenantContextFromRequest(request));
  }
}
