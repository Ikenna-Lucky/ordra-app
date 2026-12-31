import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequireIdempotency } from '../idempotency/require-idempotency.decorator';
import { RequireAllLocations } from '../common/decorators/require-all-locations.decorator';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { BankMatchSuggestionQueryDto } from './dto/bank-match-suggestion-query.dto';
import { CreateAccountingYearDto } from './dto/create-accounting-year.dto';
import { CreateAccountingPeriodDto } from './dto/create-accounting-period.dto';
import { CreateBankStatementDto } from './dto/create-bank-statement.dto';
import { CreateManualJournalDto } from './dto/create-manual-journal.dto';
import { LedgerReportQueryDto } from './dto/ledger-report-query.dto';
import { MatchBankStatementLineDto } from './dto/match-bank-statement-line.dto';
import { ReverseBankReconciliationMatchDto } from './dto/reverse-bank-reconciliation-match.dto';
import { ReverseJournalDto } from './dto/reverse-journal.dto';
import { SetPostingAccountDto } from './dto/set-posting-account.dto';
import { FinanceService } from './finance.service';

@UseGuards(AccessGuard)
@RequireAllLocations()
@Controller('finance')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('setup/posting-accounts')
  @RequirePermission('master_data.read')
  listPostingAccountReadiness(@Req() request: Request) {
    return this.finance.listPostingAccountReadiness(tenantContextFromRequest(request));
  }

  @Post('setup/standard-accounts')
  @RequirePermission('finance.ledger.manage')
  addStandardAccounts(@Req() request: Request) {
    return this.finance.addStandardAccounts(tenantContextFromRequest(request));
  }

  @Put('setup/posting-accounts/:role')
  @RequirePermission('finance.ledger.manage')
  setPostingAccount(
    @Req() request: Request,
    @Param('role') role: string,
    @Body() dto: SetPostingAccountDto,
  ) {
    return this.finance.setPostingAccount(tenantContextFromRequest(request), role, dto);
  }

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

  @Post('periods/year')
  @RequirePermission('finance.ledger.manage')
  createAccountingYear(@Req() request: Request, @Body() dto: CreateAccountingYearDto) {
    return this.finance.createAccountingYear(tenantContextFromRequest(request), dto);
  }

  @Post('periods/:periodId/lock')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  lockAccountingPeriod(@Req() request: Request, @Param('periodId') periodId: string) {
    return this.finance.lockAccountingPeriod(tenantContextFromRequest(request), periodId);
  }

  @Get('journals')
  @RequirePermission('finance.ledger.read')
  listJournals(@Req() request: Request) {
    return this.finance.listJournals(tenantContextFromRequest(request));
  }

  @Get('reports/trial-balance')
  @RequirePermission('finance.ledger.read')
  getTrialBalance(@Req() request: Request, @Query() query: LedgerReportQueryDto) {
    return this.finance.getTrialBalance(tenantContextFromRequest(request), query);
  }

  @Get('accounts/:accountId/ledger')
  @RequirePermission('finance.ledger.read')
  getAccountLedger(
    @Req() request: Request,
    @Param('accountId') accountId: string,
    @Query() query: LedgerReportQueryDto,
  ) {
    return this.finance.getAccountLedger(tenantContextFromRequest(request), accountId, query);
  }

  @Get('journals/:journalId')
  @RequirePermission('finance.ledger.read')
  getJournal(@Req() request: Request, @Param('journalId') journalId: string) {
    return this.finance.getJournal(tenantContextFromRequest(request), journalId);
  }

  @Get('bank-statements')
  @RequirePermission('finance.ledger.read')
  listBankStatements(@Req() request: Request) {
    return this.finance.listBankStatements(tenantContextFromRequest(request));
  }

  @Get('bank-statements/:statementId')
  @RequirePermission('finance.ledger.read')
  getBankStatement(@Req() request: Request, @Param('statementId') statementId: string) {
    return this.finance.getBankStatement(tenantContextFromRequest(request), statementId);
  }

  @Post('bank-statements')
  @RequirePermission('finance.ledger.manage')
  createBankStatement(@Req() request: Request, @Body() dto: CreateBankStatementDto) {
    return this.finance.createBankStatement(tenantContextFromRequest(request), dto);
  }

  @Post('bank-statements/:statementId/lines/:lineId/matches')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  matchBankStatementLine(
    @Req() request: Request,
    @Param('statementId') statementId: string,
    @Param('lineId') lineId: string,
    @Body() dto: MatchBankStatementLineDto,
  ) {
    return this.finance.matchBankStatementLine(
      tenantContextFromRequest(request),
      statementId,
      lineId,
      dto,
    );
  }

  @Get('bank-statements/:statementId/lines/:lineId/suggestions')
  @RequirePermission('finance.ledger.read')
  getBankStatementLineSuggestions(
    @Req() request: Request,
    @Param('statementId') statementId: string,
    @Param('lineId') lineId: string,
    @Query() query: BankMatchSuggestionQueryDto,
  ) {
    return this.finance.getBankStatementLineSuggestions(
      tenantContextFromRequest(request),
      statementId,
      lineId,
      query,
    );
  }

  @Post('bank-statements/:statementId/lines/:lineId/matches/:matchId/reverse')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  reverseBankReconciliationMatch(
    @Req() request: Request,
    @Param('statementId') statementId: string,
    @Param('lineId') lineId: string,
    @Param('matchId') matchId: string,
    @Body() dto: ReverseBankReconciliationMatchDto,
  ) {
    return this.finance.reverseBankReconciliationMatch(
      tenantContextFromRequest(request),
      statementId,
      lineId,
      matchId,
      dto,
    );
  }

  @Post('journals/manual')
  @RequirePermission('finance.ledger.manage')
  createManualJournal(@Req() request: Request, @Body() dto: CreateManualJournalDto) {
    return this.finance.createManualJournal(tenantContextFromRequest(request), dto);
  }

  @Post('journals/:journalId/post')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  postJournal(@Req() request: Request, @Param('journalId') journalId: string) {
    return this.finance.postJournal(tenantContextFromRequest(request), journalId);
  }

  @Post('journals/:journalId/reverse')
  @RequireIdempotency()
  @RequirePermission('finance.ledger.manage')
  reverseJournal(
    @Req() request: Request,
    @Param('journalId') journalId: string,
    @Body() dto: ReverseJournalDto,
  ) {
    return this.finance.reverseJournal(tenantContextFromRequest(request), journalId, dto);
  }
}
