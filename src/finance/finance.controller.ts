import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreateAccountingPeriodDto } from './dto/create-accounting-period.dto';
import { CreateManualJournalDto } from './dto/create-manual-journal.dto';
import { FinanceService } from './finance.service';

@UseGuards(AccessGuard)
@Controller('finance')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('periods')
  @RequirePermission('finance.ledger.read')
  listAccountingPeriods(@Req() request: Request) {
    return this.finance.listAccountingPeriods(tenantContextFromRequest(request));
  }

  @Post('periods')
  @RequirePermission('finance.ledger.manage')
  createAccountingPeriod(@Req() request: Request, @Body() dto: CreateAccountingPeriodDto) {
    return this.finance.createAccountingPeriod(tenantContextFromRequest(request), dto);
  }

  @Post('periods/:periodId/lock')
  @RequirePermission('finance.ledger.manage')
  lockAccountingPeriod(@Req() request: Request, @Param('periodId') periodId: string) {
    return this.finance.lockAccountingPeriod(tenantContextFromRequest(request), periodId);
  }

  @Get('journals')
  @RequirePermission('finance.ledger.read')
  listJournals(@Req() request: Request) {
    return this.finance.listJournals(tenantContextFromRequest(request));
  }

  @Get('journals/:journalId')
  @RequirePermission('finance.ledger.read')
  getJournal(@Req() request: Request, @Param('journalId') journalId: string) {
    return this.finance.getJournal(tenantContextFromRequest(request), journalId);
  }

  @Post('journals/manual')
  @RequirePermission('finance.ledger.manage')
  createManualJournal(@Req() request: Request, @Body() dto: CreateManualJournalDto) {
    return this.finance.createManualJournal(tenantContextFromRequest(request), dto);
  }

  @Post('journals/:journalId/post')
  @RequirePermission('finance.ledger.manage')
  postJournal(@Req() request: Request, @Param('journalId') journalId: string) {
    return this.finance.postJournal(tenantContextFromRequest(request), journalId);
  }
}
