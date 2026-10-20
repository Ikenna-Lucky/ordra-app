import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { ExportType } from '@prisma/client';
import { AccessGuard } from '../access/access.guard';
import { AllowSubscriptionPaymentAction } from '../common/decorators/allow-subscription-payment-action.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { ListExportJobsQueryDto } from '../exports/dto/list-export-jobs-query.dto';
import { ExportsService } from '../exports/exports.service';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { BackgroundJobQueryDto } from './dto/background-job-query.dto';
import { CreateSupportAccessGrantDto } from './dto/create-support-access-grant.dto';
import { RequestTenantExportDto } from './dto/request-tenant-export.dto';
import { RevokeSupportAccessGrantDto } from './dto/revoke-support-access-grant.dto';
import { UpsertRetentionPolicyDto } from './dto/upsert-retention-policy.dto';
import { OperationsService } from './operations.service';

@UseGuards(AccessGuard)
@Controller('operations')
export class OperationsController {
  constructor(private readonly operations: OperationsService, private readonly exportsService: ExportsService) {}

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

  @Post('subscription/invoices/:invoiceId/payment-link')
  @RequirePermission('operations.billing.pay')
  @AllowSubscriptionPaymentAction()
  initializePlatformInvoicePayment(@Req() request: Request, @Param('invoiceId') invoiceId: string) {
    return this.operations.initializePlatformInvoicePayment(
      tenantContextFromRequest(request),
      invoiceId,
    );
  }

  @Post('subscription/invoices/:invoiceId/verify-payment')
  @RequirePermission('operations.billing.pay')
  @AllowSubscriptionPaymentAction()
  verifyPlatformInvoicePayment(@Req() request: Request, @Param('invoiceId') invoiceId: string) {
    return this.operations.verifyPlatformInvoicePayment(
      tenantContextFromRequest(request),
      invoiceId,
    );
  }

  @Post('tenant-export')
  @RequirePermission('operations.data_export.manage')
  requestTenantExport(@Req() request: Request, @Body() dto: RequestTenantExportDto) {
    return this.operations.requestTenantExport(tenantContextFromRequest(request), dto);
  }

  @Get('tenant-export-jobs')
  @RequirePermission('operations.data_export.manage')
  listTenantExportJobs(@Req() request: Request, @Query() query: ListExportJobsQueryDto) {
    return this.exportsService.listExportJobs(
      tenantContextFromRequest(request), query, ExportType.TENANT_EXPORT,
    );
  }

  @Get('support-access/grants')
  @RequirePermission('operations.support_access.manage')
  listSupportAccessGrants(@Req() request: Request) {
    return this.operations.listSupportAccessGrants(tenantContextFromRequest(request));
  }

  @Post('support-access/grants')
  @RequirePermission('operations.support_access.manage')
  createSupportAccessGrant(@Req() request: Request, @Body() dto: CreateSupportAccessGrantDto) {
    return this.operations.createSupportAccessGrant(tenantContextFromRequest(request), dto);
  }

  @Post('support-access/grants/:grantId/revoke')
  @RequirePermission('operations.support_access.manage')
  revokeSupportAccessGrant(
    @Req() request: Request,
    @Param('grantId') grantId: string,
    @Body() dto: RevokeSupportAccessGrantDto,
  ) {
    return this.operations.revokeSupportAccessGrant(
      tenantContextFromRequest(request),
      grantId,
      dto,
    );
  }

  @Get('retention-policies')
  @RequirePermission('operations.retention.manage')
  listRetentionPolicies(@Req() request: Request) {
    return this.operations.listRetentionPolicies(tenantContextFromRequest(request));
  }

  @Post('retention-policies')
  @RequirePermission('operations.retention.manage')
  upsertRetentionPolicy(@Req() request: Request, @Body() dto: UpsertRetentionPolicyDto) {
    return this.operations.upsertRetentionPolicy(tenantContextFromRequest(request), dto);
  }
}
