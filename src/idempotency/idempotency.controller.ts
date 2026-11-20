import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { IdempotencyService } from './idempotency.service';

@UseGuards(AccessGuard)
@Controller('idempotency/requests')
export class IdempotencyController {
  constructor(private readonly idempotency: IdempotencyService) {}

  @Get(':key')
  @RequirePermission('audit.events.read')
  inspectRequest(@Req() request: Request, @Param('key') key: string) {
    return this.idempotency.inspectRequest(tenantContextFromRequest(request), key);
  }
}
