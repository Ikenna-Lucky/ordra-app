import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { AuditService } from './audit.service';
import { ListAuditEventsQueryDto } from './dto/list-audit-events-query.dto';

@UseGuards(AccessGuard)
@Controller('audit/events')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermission('audit.events.read')
  listEvents(@Req() request: Request, @Query() query: ListAuditEventsQueryDto) {
    return this.audit.listEvents(tenantContextFromRequest(request), query);
  }
}
