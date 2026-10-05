import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { RequestEmailDispatchDto } from './dto/request-email-dispatch.dto';
import { EmailDispatchService } from './email-dispatch.service';

@UseGuards(AccessGuard)
@Controller('email-dispatches')
export class EmailDispatchController {
  constructor(private readonly emailDispatch: EmailDispatchService) {}

  @Get()
  @RequirePermission('email.dispatch.manage')
  listEmailDispatches(@Req() request: Request) {
    return this.emailDispatch.listEmailDispatches(tenantContextFromRequest(request));
  }

  @Get(':emailDispatchId')
  @RequirePermission('email.dispatch.manage')
  getEmailDispatch(@Req() request: Request, @Param('emailDispatchId') emailDispatchId: string) {
    return this.emailDispatch.getEmailDispatch(
      tenantContextFromRequest(request),
      emailDispatchId,
    );
  }

  @Post()
  @RequirePermission('email.dispatch.manage')
  requestEmailDispatch(@Req() request: Request, @Body() dto: RequestEmailDispatchDto) {
    return this.emailDispatch.requestEmailDispatch(tenantContextFromRequest(request), dto);
  }
}
