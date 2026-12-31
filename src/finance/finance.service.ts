import { assertMoneyMinor } from '../common/money';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AccountingPeriodStatus,
  BankReconciliationLineStatus,
  BankReconciliationMatchedEntityType,
  BankReconciliationMatchStatus,
  BankStatementLineDirection,
  BankStatementStatus,
  CustomerPaymentStatus,
  JournalSourceType,
  JournalStatus,
  JournalType,
  Prisma,
  SupplierPaymentStatus,
  TaxType,
} from '@prisma/client';
import { startOfNextDay } from '../common/accounting-date';
import { assertBaseCurrencyOnlyCurrency } from '../common/currency-policy';
import { PrismaService } from '../database/prisma.service';
import { postingTransaction } from '../idempotency/posting-transaction';
import { TenantContext } from '../tenancy/tenancy.service';
import { BankMatchSuggestionQueryDto } from './dto/bank-match-suggestion-query.dto';
import { CreateAccountingYearDto } from './dto/create-accounting-year.dto';
import { CreateAccountingPeriodDto } from './dto/create-accounting-period.dto';
import {
  CreateManualJournalDto,
  CreateManualJournalLineDto,
} from './dto/create-manual-journal.dto';
import { CreateBankStatementDto } from './dto/create-bank-statement.dto';
import { LedgerReportQueryDto } from './dto/ledger-report-query.dto';
import { MatchBankStatementLineDto } from './dto/match-bank-statement-line.dto';
import { ReverseBankReconciliationMatchDto } from './dto/reverse-bank-reconciliation-match.dto';
import { ReverseJournalDto } from './dto/reverse-journal.dto';
import { SetPostingAccountDto } from './dto/set-posting-account.dto';
import {
  POSTING_ACCOUNT_REQUIREMENTS,
  postingAccountRequirement,
  PostingAccountRole,
} from './posting-account-requirements';
import { financialYearStart, monthlyPeriods } from './monthly-periods';
import { addStandardAccounts } from './standard-accounts';

type LedgerReportDateRange = {
  journalDate?: Prisma.DateTimeFilter;
};
type InvoiceJournalInput = {
  id: string;
  tenantId: string;
  reference: string;
  customerId: string;
  invoiceDate: Date;
  subtotalMinor: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
};
type CustomerPaymentJournalInput = {
  id: string;
  tenantId: string;
  reference: string;
  customerId: string;
  bankAccountId: string | null;
  paymentDate: Date;
  amountMinor: number;
};
type CreditNoteJournalInput = {
  id: string;
  tenantId: string;
  reference: string;
  customerId: string;
  creditNoteDate: Date;
  subtotalMinor: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
};
type SupplierBillJournalInput = {
  id: string;
  tenantId: string;
  reference: string;
  supplierId: string;
  billDate: Date;
  subtotalMinor: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
};
type SupplierPaymentJournalInput = {
  id: string;
  tenantId: string;
  reference: string;
  supplierId: string;
  bankAccountId: string | null;
  paymentDate: Date;
  amountMinor: number;
};

@Injectable()
export class FinanceService {
  constructor(private readonly prisma: PrismaService) {}

  async listPostingAccountReadiness(context: TenantContext) {
    const mappings = await this.prisma.financePostingAccountMapping.findMany({
      where: { tenantId: context.tenantId },
      include: { account: true },
    });
    const byRole = new Map(mappings.map((mapping) => [mapping.role, mapping.account]));

    return POSTING_ACCOUNT_REQUIREMENTS.map((requirement) => {
      const account = byRole.get(requirement.role);
      const status = !account
        ? 'UNMAPPED'
        : !account.isActive
          ? 'INACTIVE'
          : !account.isPosting
            ? 'NOT_POSTING'
            : account.accountType !== requirement.accountType
              ? 'WRONG_TYPE'
              : 'READY';
      return {
        ...requirement,
        accountId: account?.id ?? null,
        accountCode: account?.code ?? null,
        accountName: account?.name ?? null,
        status,
      };
    });
  }

  async setPostingAccount(context: TenantContext, role: string, dto: SetPostingAccountDto) {
    const requirement = postingAccountRequirement(role);
    if (!requirement) {
      throw new BadRequestException('Unknown finance posting role.');
    }

    return postingTransaction(this.prisma, context, async (tx) => {
      const account = await tx.chartAccount.findFirst({
        where: { id: dto.accountId, tenantId: context.tenantId },
      });
      if (!account || !account.isActive || !account.isPosting) {
        throw new BadRequestException('Choose an active posting account in this workspace.');
      }
      if (account.accountType !== requirement.accountType) {
        throw new BadRequestException(
          `${requirement.name} requires a ${requirement.accountType} account.`,
        );
      }

      const previous = await tx.financePostingAccountMapping.findUnique({
        where: { tenantId_role: { tenantId: context.tenantId, role } },
      });
      const mapping = await tx.financePostingAccountMapping.upsert({
        where: { tenantId_role: { tenantId: context.tenantId, role } },
        create: { tenantId: context.tenantId, role, accountId: account.id },
        update: { accountId: account.id },
        include: { account: true },
      });
      if (previous?.accountId !== account.id) {
        await tx.auditEvent.create({
          data: {
            tenantId: context.tenantId,
            userId: context.userId,
            action: 'FINANCE_POSTING_ACCOUNT_MAPPED',
            entityType: 'FinancePostingAccountMapping',
            entityId: `${context.tenantId}:${role}`,
            metadata: {
              role,
              previousAccountId: previous?.accountId ?? null,
              accountId: account.id,
            },
          },
        });
      }
      return mapping;
    });
  }

  listAccountingPeriods(context: TenantContext) {
    return this.prisma.accountingPeriod.findMany({
      where: { tenantId: context.tenantId },
      orderBy: { periodStart: 'desc' },
    });
  }

  async createAccountingPeriod(context: TenantContext, dto: CreateAccountingPeriodDto) {
    const periodStart = new Date(dto.periodStart);
    const periodEnd = new Date(dto.periodEnd);
    this.assertDateOrder(periodStart, periodEnd, 'Period end cannot be before period start.');

    return postingTransaction(this.prisma, context, async (tx) => {
      // Period overlap creates ambiguous posting rules, so reject it at creation time.
      const overlappingPeriod = await tx.accountingPeriod.findFirst({
        where: {
          tenantId: context.tenantId,
          periodStart: { lte: periodEnd },
          periodEnd: { gte: periodStart },
        },
      });

      if (overlappingPeriod) {
        throw new BadRequestException('Accounting period overlaps an existing period.');
      }

      const period = await tx.accountingPeriod.create({
        data: {
          tenantId: context.tenantId,
          name: dto.name,
          periodStart,
          periodEnd,
        },
      });

      await this.recordFinanceAudit(tx, context, period.id, 'ACCOUNTING_PERIOD_CREATED', {
        name: period.name,
        periodStart: period.periodStart.toISOString(),
        periodEnd: period.periodEnd.toISOString(),
      });

      return period;
    });
  }

  async addStandardAccounts(context: TenantContext) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const result = await addStandardAccounts(tx, context.tenantId);
      if (result.accountsAdded || result.rolesConnected)
        await this.recordFinanceAudit(
          tx,
          context,
          context.tenantId,
          'STANDARD_ACCOUNTS_ADDED',
          result,
        );
      return result;
    });
  }

  // The first time, this creates the current financial year. After that, the next 12 months.
  async createAccountingYear(context: TenantContext, dto: CreateAccountingYearDto) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const lastPeriod = await tx.accountingPeriod.findFirst({
        where: { tenantId: context.tenantId },
        orderBy: { periodEnd: 'desc' },
      });
      const today = new Date();
      let start: Date;

      if (lastPeriod) {
        const oneYearAhead = new Date(today);
        oneYearAhead.setUTCFullYear(oneYearAhead.getUTCFullYear() + 1);
        if (lastPeriod.periodEnd > oneYearAhead)
          throw new BadRequestException('Your periods already cover the next 12 months.');
        start = startOfNextDay(lastPeriod.periodEnd.toISOString());
      } else {
        if (!dto.startMonth)
          throw new BadRequestException('Choose the month your financial year starts.');
        start = financialYearStart(dto.startMonth, today);
      }

      const periods = monthlyPeriods(start);
      await tx.accountingPeriod.createMany({
        data: periods.map((period) => ({ ...period, tenantId: context.tenantId })),
      });
      await this.recordFinanceAudit(tx, context, context.tenantId, 'ACCOUNTING_YEAR_CREATED', {
        firstPeriod: periods[0].name,
        lastPeriod: periods[periods.length - 1].name,
      });
      return { periodsAdded: periods.length };
    });
  }

  async lockAccountingPeriod(context: TenantContext, periodId: string) {
    return postingTransaction(this.prisma, context, async (tx) => {
      const period = await tx.accountingPeriod.findFirst({
        where: { id: periodId, tenantId: context.tenantId },
      });

      if (!period) {
        throw new NotFoundException('Accounting period not found for this tenant.');
      }

      if (
        period.status !== AccountingPeriodStatus.OPEN &&
        period.status !== AccountingPeriodStatus.REOPENED
      ) {
        throw new BadRequestException('Only open or reopened accounting periods can be locked.');
      }

      const unpostedJournalCount = await tx.journal.count({
        where: {
          tenantId: context.tenantId,
          periodId: period.id,
          status: { in: [JournalStatus.DRAFT, JournalStatus.PENDING_APPROVAL] },
        },
      });

      if (unpostedJournalCount > 0) {
        throw new BadRequestException('Accounting period has unposted journals.');
      }

      const lockedPeriod = await tx.accountingPeriod.update({
        where: { id: period.id },
        data: {
          status: AccountingPeriodStatus.LOCKED,
          lockedAt: new Date(),
          lockedByUserId: context.userId,
        },
      });

      await this.recordFinanceAudit(tx, context, period.id, 'ACCOUNTING_PERIOD_LOCKED', {
        name: period.name,
      });

      return lockedPeriod;
    });
  }

  listJournals(context: TenantContext) {
    return this.prisma.journal.findMany({
      where: { tenantId: context.tenantId },
      include: this.journalInclude(),
      orderBy: { journalDate: 'desc' },
    });
  }

  async getTrialBalance(context: TenantContext, query: LedgerReportQueryDto) {
    const range = this.buildLedgerReportDateRange(query);
    const [accounts, journalLines] = await Promise.all([
      this.prisma.chartAccount.findMany({
        where: { tenantId: context.tenantId, isActive: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.journalLine.findMany({
        where: {
          tenantId: context.tenantId,
          journal: {
            tenantId: context.tenantId,
            status: JournalStatus.POSTED,
            journalDate: range.journalDate,
          },
        },
        include: { account: true },
      }),
    ]);

    const totalsByAccountId = new Map<string, { debitMinor: number; creditMinor: number }>();
    for (const line of journalLines) {
      const totals = totalsByAccountId.get(line.accountId) ?? { debitMinor: 0, creditMinor: 0 };
      totals.debitMinor += line.debitMinor;
      totals.creditMinor += line.creditMinor;
      totalsByAccountId.set(line.accountId, totals);
    }

    const accountsWithBalances = accounts.map((account) => {
      const totals = totalsByAccountId.get(account.id) ?? { debitMinor: 0, creditMinor: 0 };
      return {
        accountId: account.id,
        code: account.code,
        name: account.name,
        accountType: account.accountType,
        debitMinor: totals.debitMinor,
        creditMinor: totals.creditMinor,
        netDebitMinor: Math.max(totals.debitMinor - totals.creditMinor, 0),
        netCreditMinor: Math.max(totals.creditMinor - totals.debitMinor, 0),
      };
    });

    const totalDebitMinor = accountsWithBalances.reduce(
      (total, account) => total + account.debitMinor,
      0,
    );
    const totalCreditMinor = accountsWithBalances.reduce(
      (total, account) => total + account.creditMinor,
      0,
    );

    return {
      period: this.reportPeriod(query),
      totalDebitMinor,
      totalCreditMinor,
      isBalanced: totalDebitMinor === totalCreditMinor,
      accounts: accountsWithBalances,
    };
  }

  async getAccountLedger(context: TenantContext, accountId: string, query: LedgerReportQueryDto) {
    const range = this.buildLedgerReportDateRange(query);
    const account = await this.prisma.chartAccount.findFirst({
      where: { id: accountId, tenantId: context.tenantId },
    });

    if (!account) {
      throw new NotFoundException('Ledger account not found for this tenant.');
    }

    // With no start date, every entry is listed below, so we start from zero.
    let openingBalanceMinor = 0;
    if (query.startDate) {
      const earlier = await this.prisma.journalLine.aggregate({
        where: {
          tenantId: context.tenantId,
          accountId,
          journal: {
            tenantId: context.tenantId,
            status: JournalStatus.POSTED,
            journalDate: { lt: new Date(query.startDate) },
          },
        },
        _sum: { debitMinor: true, creditMinor: true },
      });
      openingBalanceMinor = (earlier._sum.debitMinor ?? 0) - (earlier._sum.creditMinor ?? 0);
    }

    const lines = await this.prisma.journalLine.findMany({
      where: {
        tenantId: context.tenantId,
        accountId,
        journal: {
          tenantId: context.tenantId,
          status: JournalStatus.POSTED,
          journalDate: range.journalDate,
        },
      },
      include: {
        journal: true,
        partner: true,
        product: true,
      },
      orderBy: [{ journal: { journalDate: 'asc' } }, { createdAt: 'asc' }],
    });

    let runningBalanceMinor = openingBalanceMinor;
    const movements = lines.map((line) => {
      runningBalanceMinor += line.debitMinor - line.creditMinor;

      return {
        journalLineId: line.id,
        journalId: line.journalId,
        journalReference: line.journal.reference,
        journalDate: line.journal.journalDate,
        sourceType: line.journal.sourceType,
        sourceId: line.journal.sourceId,
        debitMinor: line.debitMinor,
        creditMinor: line.creditMinor,
        runningBalanceMinor,
        partnerName: line.partner?.name ?? null,
        productName: line.product?.name ?? null,
        memo: line.memo ?? line.journal.memo,
      };
    });

    return {
      period: this.reportPeriod(query),
      account: {
        accountId: account.id,
        code: account.code,
        name: account.name,
        accountType: account.accountType,
      },
      openingBalanceMinor,
      closingBalanceMinor: runningBalanceMinor,
      movements,
    };
  }

  async getJournal(context: TenantContext, journalId: string) {
    const journal = await this.prisma.journal.findFirst({
      where: { id: journalId, tenantId: context.tenantId },
      include: this.journalInclude(),
    });

    if (!journal) {
      throw new NotFoundException('Journal not found for this tenant.');
    }

    return journal;
  }

  listBankStatements(context: TenantContext) {
    return this.prisma.bankStatement.findMany({
      where: { tenantId: context.tenantId },
      include: this.bankStatementInclude(),
      orderBy: [{ periodEnd: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async getBankStatement(context: TenantContext, statementId: string) {
    const statement = await this.prisma.bankStatement.findFirst({
      where: { id: statementId, tenantId: context.tenantId },
      include: this.bankStatementInclude(),
    });

    if (!statement) {
      throw new NotFoundException('Bank statement not found for this tenant.');
    }

    return statement;
  }

  async getBankStatementLineSuggestions(
    context: TenantContext,
    statementId: string,
    lineId: string,
    query: BankMatchSuggestionQueryDto,
  ) {
    const line = await this.prisma.bankStatementLine.findFirst({
      where: {
        id: lineId,
        tenantId: context.tenantId,
        bankStatementId: statementId,
      },
      include: { bankStatement: true },
    });

    if (!line) {
      throw new NotFoundException('Bank statement line not found for this tenant.');
    }

    if (line.bankStatement.status === BankStatementStatus.CANCELLED) {
      throw new BadRequestException('Cancelled bank statements cannot receive match suggestions.');
    }

    const remainingAmountMinor = line.amountMinor - line.matchedAmountMinor;
    if (remainingAmountMinor <= 0) {
      return { statementLineId: line.id, remainingAmountMinor, suggestions: [] };
    }

    const toleranceDays = query.toleranceDays ?? 7;
    const dateWindow = this.dateWindow(line.transactionDate, toleranceDays);

    // Suggestions stay conservative: exact amount, same bank account and nearby transaction date.
    const suggestions =
      line.direction === BankStatementLineDirection.INFLOW
        ? await this.getCustomerPaymentSuggestions(context, line, remainingAmountMinor, dateWindow)
        : await this.getSupplierPaymentSuggestions(context, line, remainingAmountMinor, dateWindow);

    return {
      statementLineId: line.id,
      direction: line.direction,
      remainingAmountMinor,
      toleranceDays,
      suggestions,
    };
  }

  async createBankStatement(context: TenantContext, dto: CreateBankStatementDto) {
    const periodStart = new Date(dto.periodStart);
    const periodEnd = new Date(dto.periodEnd);
    this.assertDateOrder(
      periodStart,
      periodEnd,
      'Bank statement period end cannot be before start.',
    );
    const reference = dto.reference.toUpperCase();

    return postingTransaction(this.prisma, context, async (tx) => {
      const bankAccount = await tx.bankAccount.findFirst({
        where: { id: dto.bankAccountId, tenantId: context.tenantId, isActive: true },
      });

      if (!bankAccount) {
        throw new NotFoundException('Bank account not found for this tenant.');
      }

      const duplicateReference = await tx.bankStatement.findUnique({
        where: {
          tenantId_reference: {
            tenantId: context.tenantId,
            reference,
          },
        },
      });

      if (duplicateReference) {
        throw new BadRequestException('Bank statement reference already exists for this tenant.');
      }

      const currencyCode = await this.tenantTransactionCurrency(
        context,
        tx,
        dto.currencyCode ?? bankAccount.currencyCode,
      );

      const statement = await tx.bankStatement.create({
        data: {
          tenantId: context.tenantId,
          bankAccountId: bankAccount.id,
          reference,
          periodStart,
          periodEnd,
          currencyCode,
          openingBalanceMinor: dto.openingBalanceMinor,
          closingBalanceMinor: dto.closingBalanceMinor,
          lines: {
            create: dto.lines.map((line) => ({
              tenantId: context.tenantId,
              bankAccountId: bankAccount.id,
              transactionDate: new Date(line.transactionDate),
              direction: line.direction,
              amountMinor: line.amountMinor,
              description: line.description,
              externalReference: line.externalReference,
            })),
          },
        },
        include: this.bankStatementInclude(),
      });

      await this.recordFinanceAudit(tx, context, statement.id, 'BANK_STATEMENT_IMPORTED', {
        reference: statement.reference,
        bankAccountId: bankAccount.id,
        periodStart: statement.periodStart.toISOString(),
        periodEnd: statement.periodEnd.toISOString(),
        lineCount: statement.lines.length,
      });

      return statement;
    });
  }

  async matchBankStatementLine(
    context: TenantContext,
    statementId: string,
    lineId: string,
    dto: MatchBankStatementLineDto,
  ) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const line = await tx.bankStatementLine.findFirst({
          where: {
            id: lineId,
            tenantId: context.tenantId,
            bankStatementId: statementId,
          },
          include: { bankStatement: true },
        });

        if (!line) {
          throw new NotFoundException('Bank statement line not found for this tenant.');
        }

        if (line.bankStatement.status === BankStatementStatus.CANCELLED) {
          throw new BadRequestException('Cancelled bank statements cannot be reconciled.');
        }

        const remainingLineAmount = line.amountMinor - line.matchedAmountMinor;
        if (dto.amountMinor > remainingLineAmount) {
          throw new BadRequestException(
            'Match amount exceeds remaining bank statement line amount.',
          );
        }

        await this.assertMatchablePayment(context, line, dto, tx);

        const match = await tx.bankReconciliationMatch.create({
          data: {
            tenantId: context.tenantId,
            statementLineId: line.id,
            matchedEntityType: dto.matchedEntityType,
            matchedEntityId: dto.matchedEntityId,
            amountMinor: dto.amountMinor,
            acceptedByUserId: context.userId,
          },
        });

        const nextMatchedAmountMinor = line.matchedAmountMinor + dto.amountMinor;
        await tx.bankStatementLine.update({
          where: { id: line.id },
          data: {
            matchedAmountMinor: nextMatchedAmountMinor,
            status: this.nextBankStatementLineStatus(line.amountMinor, nextMatchedAmountMinor),
          },
        });

        await this.refreshBankStatementStatus(context, line.bankStatementId, tx);

        await this.recordFinanceAudit(tx, context, match.id, 'BANK_RECONCILIATION_MATCH_ACCEPTED', {
          bankStatementId: line.bankStatementId,
          bankStatementReference: line.bankStatement.reference,
          statementLineId: line.id,
          matchedEntityType: dto.matchedEntityType,
          matchedEntityId: dto.matchedEntityId,
          amountMinor: dto.amountMinor,
          note: dto.note,
        });

        return tx.bankStatement.findFirstOrThrow({
          where: { id: line.bankStatementId, tenantId: context.tenantId },
          include: this.bankStatementInclude(),
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async reverseBankReconciliationMatch(
    context: TenantContext,
    statementId: string,
    lineId: string,
    matchId: string,
    dto: ReverseBankReconciliationMatchDto,
  ) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const match = await tx.bankReconciliationMatch.findFirst({
          where: {
            id: matchId,
            tenantId: context.tenantId,
            statementLineId: lineId,
          },
          include: { statementLine: { include: { bankStatement: true } } },
        });

        if (!match || match.statementLine.bankStatementId !== statementId) {
          throw new NotFoundException('Bank reconciliation match not found for this tenant.');
        }

        if (match.status !== BankReconciliationMatchStatus.ACCEPTED) {
          throw new BadRequestException('Only accepted reconciliation matches can be reversed.');
        }

        if (match.statementLine.bankStatement.status === BankStatementStatus.CANCELLED) {
          throw new BadRequestException('Cancelled bank statements cannot be changed.');
        }

        const nextMatchedAmountMinor = match.statementLine.matchedAmountMinor - match.amountMinor;
        if (nextMatchedAmountMinor < 0) {
          throw new BadRequestException('Bank statement line match state is inconsistent.');
        }

        await tx.bankReconciliationMatch.update({
          where: { id: match.id },
          data: {
            status: BankReconciliationMatchStatus.REVERSED,
            reversedAt: new Date(),
            reverseReason: dto.reason,
          },
        });

        await tx.bankStatementLine.update({
          where: { id: match.statementLineId },
          data: {
            matchedAmountMinor: nextMatchedAmountMinor,
            status: this.nextBankStatementLineStatus(
              match.statementLine.amountMinor,
              nextMatchedAmountMinor,
            ),
          },
        });

        await this.refreshBankStatementStatus(context, match.statementLine.bankStatementId, tx);

        await this.recordFinanceAudit(tx, context, match.id, 'BANK_RECONCILIATION_MATCH_REVERSED', {
          bankStatementId: match.statementLine.bankStatementId,
          bankStatementReference: match.statementLine.bankStatement.reference,
          statementLineId: match.statementLineId,
          matchedEntityType: match.matchedEntityType,
          matchedEntityId: match.matchedEntityId,
          amountMinor: match.amountMinor,
          reason: dto.reason,
        });

        return tx.bankStatement.findFirstOrThrow({
          where: { id: match.statementLine.bankStatementId, tenantId: context.tenantId },
          include: this.bankStatementInclude(),
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async createManualJournal(context: TenantContext, dto: CreateManualJournalDto) {
    const journalDate = new Date(dto.journalDate);
    const reference = dto.reference.toUpperCase();

    return postingTransaction(this.prisma, context, async (tx) => {
      const period = await this.findOpenPeriodForDate(context, journalDate, tx);
      const lineDrafts = await this.buildJournalLineDrafts(context, dto.lines, tx);
      this.assertBalancedJournal(lineDrafts);

      const duplicateReference = await tx.journal.findUnique({
        where: {
          tenantId_reference: {
            tenantId: context.tenantId,
            reference,
          },
        },
      });

      if (duplicateReference) {
        throw new BadRequestException('Journal reference already exists for this tenant.');
      }

      const journal = await tx.journal.create({
        data: {
          tenantId: context.tenantId,
          reference,
          journalType: JournalType.MANUAL,
          sourceType: JournalSourceType.MANUAL,
          journalDate,
          periodId: period.id,
          memo: dto.memo,
          lines: { create: lineDrafts },
        },
        include: this.journalInclude(),
      });

      await this.recordFinanceAudit(tx, context, journal.id, 'MANUAL_JOURNAL_CREATED', {
        reference: journal.reference,
        journalDate: journal.journalDate.toISOString(),
        periodId: period.id,
      });

      return journal;
    });
  }

  async postJournal(context: TenantContext, journalId: string) {
    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const journal = await tx.journal.findFirst({
          where: { id: journalId, tenantId: context.tenantId },
          include: { period: true, lines: true },
        });

        if (!journal) {
          throw new NotFoundException('Journal not found for this tenant.');
        }

        if (journal.status === JournalStatus.POSTED) {
          return tx.journal.findFirstOrThrow({
            where: { id: journal.id, tenantId: context.tenantId },
            include: this.journalInclude(),
          });
        }

        if (journal.status !== JournalStatus.DRAFT) {
          throw new BadRequestException('Only draft journals can be posted.');
        }

        if (!this.isPostingPeriod(journal.period.status)) {
          throw new BadRequestException('Journal period is closed for posting.');
        }

        if (journal.lines.length < 2) {
          throw new BadRequestException('Journal must have at least two lines before posting.');
        }

        // This is the core ledger invariant: posted journals must balance exactly.
        this.assertBalancedJournal(journal.lines);

        const postResult = await tx.journal.updateMany({
          where: { id: journal.id, tenantId: context.tenantId, status: JournalStatus.DRAFT },
          data: {
            status: JournalStatus.POSTED,
            postedAt: new Date(),
            postedByUserId: context.userId,
          },
        });

        if (postResult.count !== 1) {
          throw new BadRequestException('Journal changed while posting. Please retry.');
        }

        const postedJournal = await tx.journal.findFirstOrThrow({
          where: { id: journal.id, tenantId: context.tenantId },
          include: this.journalInclude(),
        });

        await this.recordFinanceAudit(tx, context, journal.id, 'JOURNAL_POSTED', {
          reference: journal.reference,
          journalDate: journal.journalDate.toISOString(),
          periodId: journal.periodId,
        });

        return postedJournal;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async reverseJournal(context: TenantContext, journalId: string, dto: ReverseJournalDto) {
    const reversalDate = dto.reversalDate ? new Date(dto.reversalDate) : new Date();
    const reference = dto.reference.toUpperCase();

    return postingTransaction(
      this.prisma,
      context,
      async (tx) => {
        const journal = await tx.journal.findFirst({
          where: { id: journalId, tenantId: context.tenantId },
          include: { lines: true },
        });

        if (!journal) {
          throw new NotFoundException('Journal not found for this tenant.');
        }

        if (journal.status !== JournalStatus.POSTED) {
          throw new BadRequestException('Only posted journals can be reversed.');
        }

        if (journal.journalType !== JournalType.MANUAL) {
          throw new BadRequestException(
            'Only manual journals can be reversed here. Operational source documents need their own reversal workflow.',
          );
        }

        if (journal.lines.length < 2) {
          throw new BadRequestException('Posted journal must have lines before reversal.');
        }

        const existingReversal = await tx.journal.findFirst({
          where: { tenantId: context.tenantId, reversalOfJournalId: journal.id },
        });

        if (existingReversal) {
          throw new BadRequestException('Journal already has a reversal.');
        }

        const duplicateReference = await tx.journal.findUnique({
          where: {
            tenantId_reference: {
              tenantId: context.tenantId,
              reference,
            },
          },
        });

        if (duplicateReference) {
          throw new BadRequestException('Journal reference already exists for this tenant.');
        }

        const reversal = await this.createReversalJournal(tx, context, journal, {
          reference,
          reversalDate,
          reason: dto.reason,
        });

        return { originalJournalId: journal.id, reversal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  // Undo the accounts side of a payment. The caller fixes the invoice or bill in the same transaction.
  async reversePaymentJournal(
    context: TenantContext,
    payment: { id: string; paymentDate: Date },
    matchedEntityType: BankReconciliationMatchedEntityType,
    reason: string,
    tx: Prisma.TransactionClient,
  ) {
    const bankMatch = await tx.bankReconciliationMatch.findFirst({
      where: {
        tenantId: context.tenantId,
        matchedEntityType,
        matchedEntityId: payment.id,
        status: BankReconciliationMatchStatus.ACCEPTED,
      },
    });

    if (bankMatch) {
      throw new BadRequestException(
        'This payment is matched to a bank transaction. Undo the bank match first.',
      );
    }

    const journal = await tx.journal.findFirst({
      where: {
        tenantId: context.tenantId,
        sourceType: JournalSourceType.PAYMENT,
        sourceId: payment.id,
        journalType: JournalType.AUTOMATIC,
      },
      include: { lines: true },
    });

    if (!journal) {
      throw new BadRequestException('The accounts entry for this payment was not found.');
    }

    // Use today, so a closed month stays as it was reported.
    const today = new Date();
    return this.createReversalJournal(tx, context, journal, {
      reference: `${journal.reference}-REV`,
      reversalDate: payment.paymentDate > today ? payment.paymentDate : today,
      reason,
    });
  }

  private async createReversalJournal(
    tx: Prisma.TransactionClient,
    context: TenantContext,
    journal: Prisma.JournalGetPayload<{ include: { lines: true } }>,
    { reference, reversalDate, reason }: { reference: string; reversalDate: Date; reason: string },
  ) {
    const period = await this.findOpenPeriodForDate(context, reversalDate, tx);
    const reversalLines = journal.lines.map((line) => ({
      tenantId: context.tenantId,
      accountId: line.accountId,
      debitMinor: line.creditMinor,
      creditMinor: line.debitMinor,
      partnerId: line.partnerId,
      productId: line.productId,
      memo: line.memo ? `Reversal: ${line.memo}` : `Reversal of ${journal.reference}`,
    }));

    // Reversal journals preserve history: the original stays posted and this entry offsets it.
    this.assertBalancedJournal(reversalLines);

    const reversal = await tx.journal.create({
      data: {
        tenantId: context.tenantId,
        reference,
        journalType: JournalType.REVERSAL,
        status: JournalStatus.POSTED,
        sourceType: journal.sourceType,
        sourceId: journal.sourceId ?? journal.id,
        journalDate: reversalDate,
        periodId: period.id,
        postedAt: new Date(),
        postedByUserId: context.userId,
        reversalOfJournalId: journal.id,
        memo: `Reversal of ${journal.reference}: ${reason}`,
        lines: { create: reversalLines },
      },
      include: this.journalInclude(),
    });

    await this.recordFinanceAudit(tx, context, reversal.id, 'JOURNAL_REVERSED', {
      originalJournalId: journal.id,
      originalReference: journal.reference,
      reversalReference: reversal.reference,
      reversalDate: reversal.journalDate.toISOString(),
      periodId: period.id,
      reason,
    });

    return reversal;
  }

  async createPostedInvoiceJournal(
    context: TenantContext,
    invoice: InvoiceJournalInput,
    tx: Prisma.TransactionClient,
  ) {
    const existingJournal = await tx.journal.findFirst({
      where: {
        tenantId: context.tenantId,
        sourceType: JournalSourceType.INVOICE,
        sourceId: invoice.id,
      },
    });

    if (existingJournal) {
      throw new BadRequestException('Invoice already has a ledger journal.');
    }

    const period = await this.findOpenPeriodForDate(context, invoice.invoiceDate, tx);
    const receivablesAccount = await this.findPostingAccount(context, 'ACCOUNTS_RECEIVABLE', tx);
    const revenueAccount = await this.findPostingAccount(context, 'SALES_REVENUE', tx);
    const vatPayableAccount =
      invoice.taxTotalMinor > 0
        ? await this.findPostingAccount(context, 'TAX_PAYABLE', tx)
        : undefined;

    // Automatic postings use the tenant's configured account for each ledger role.
    const lines = [
      {
        tenantId: context.tenantId,
        accountId: receivablesAccount.id,
        debitMinor: invoice.grandTotalMinor,
        creditMinor: 0,
        partnerId: invoice.customerId,
        memo: `Receivable for invoice ${invoice.reference}`,
      },
      {
        tenantId: context.tenantId,
        accountId: revenueAccount.id,
        debitMinor: 0,
        creditMinor: invoice.subtotalMinor,
        partnerId: invoice.customerId,
        memo: `Revenue for invoice ${invoice.reference}`,
      },
      ...(invoice.taxTotalMinor > 0 && vatPayableAccount
        ? [
            {
              tenantId: context.tenantId,
              accountId: vatPayableAccount.id,
              debitMinor: 0,
              creditMinor: invoice.taxTotalMinor,
              partnerId: invoice.customerId,
              memo: `Tax payable for invoice ${invoice.reference}`,
            },
          ]
        : []),
    ];

    this.assertBalancedJournal(lines);

    return tx.journal.create({
      data: {
        tenantId: context.tenantId,
        reference: `JRN-${invoice.reference}`,
        journalType: JournalType.AUTOMATIC,
        status: JournalStatus.POSTED,
        sourceType: JournalSourceType.INVOICE,
        sourceId: invoice.id,
        journalDate: invoice.invoiceDate,
        periodId: period.id,
        postedAt: new Date(),
        postedByUserId: context.userId,
        memo: `Invoice posting for ${invoice.reference}`,
        lines: { create: lines },
      },
      include: this.journalInclude(),
    });
  }

  async createPostedCustomerPaymentJournal(
    context: TenantContext,
    payment: CustomerPaymentJournalInput,
    tx: Prisma.TransactionClient,
  ) {
    const existingJournal = await tx.journal.findFirst({
      where: {
        tenantId: context.tenantId,
        sourceType: JournalSourceType.PAYMENT,
        sourceId: payment.id,
      },
    });

    if (existingJournal) {
      throw new BadRequestException('Customer payment already has a ledger journal.');
    }

    const period = await this.findOpenPeriodForDate(context, payment.paymentDate, tx);
    const cashBankAccount = payment.bankAccountId
      ? await this.findBankLedgerAccount(context, payment.bankAccountId, tx)
      : await this.findPostingAccount(context, 'CASH_BANK', tx);
    const receivablesAccount = await this.findPostingAccount(context, 'ACCOUNTS_RECEIVABLE', tx);

    // Receipts settle AR immediately; bank reconciliation will later prove the bank statement match.
    const lines = [
      {
        tenantId: context.tenantId,
        accountId: cashBankAccount.id,
        debitMinor: payment.amountMinor,
        creditMinor: 0,
        partnerId: payment.customerId,
        memo: `Cash received for payment ${payment.reference}`,
      },
      {
        tenantId: context.tenantId,
        accountId: receivablesAccount.id,
        debitMinor: 0,
        creditMinor: payment.amountMinor,
        partnerId: payment.customerId,
        memo: `Receivable settled by payment ${payment.reference}`,
      },
    ];

    this.assertBalancedJournal(lines);

    return tx.journal.create({
      data: {
        tenantId: context.tenantId,
        reference: `JRN-PAY-${payment.reference}`,
        journalType: JournalType.AUTOMATIC,
        status: JournalStatus.POSTED,
        sourceType: JournalSourceType.PAYMENT,
        sourceId: payment.id,
        journalDate: payment.paymentDate,
        periodId: period.id,
        postedAt: new Date(),
        postedByUserId: context.userId,
        memo: `Customer payment posting for ${payment.reference}`,
        lines: { create: lines },
      },
      include: this.journalInclude(),
    });
  }

  async createPostedCreditNoteJournal(
    context: TenantContext,
    creditNote: CreditNoteJournalInput,
    tx: Prisma.TransactionClient,
  ) {
    const existingJournal = await tx.journal.findFirst({
      where: {
        tenantId: context.tenantId,
        sourceType: JournalSourceType.CREDIT_NOTE,
        sourceId: creditNote.id,
      },
    });

    if (existingJournal) {
      throw new BadRequestException('Credit note already has a ledger journal.');
    }

    const period = await this.findOpenPeriodForDate(context, creditNote.creditNoteDate, tx);
    const salesReturnsAccount = await this.findPostingAccount(context, 'SALES_RETURNS', tx);
    const receivablesAccount = await this.findPostingAccount(context, 'ACCOUNTS_RECEIVABLE', tx);
    const vatPayableAccount =
      creditNote.taxTotalMinor > 0
        ? await this.findPostingAccount(context, 'TAX_PAYABLE', tx)
        : undefined;

    // Credit notes reduce receivables and reverse the sales/tax effect without touching returned stock.
    const lines = [
      {
        tenantId: context.tenantId,
        accountId: salesReturnsAccount.id,
        debitMinor: creditNote.subtotalMinor,
        creditMinor: 0,
        partnerId: creditNote.customerId,
        memo: `Sales return for credit note ${creditNote.reference}`,
      },
      ...(creditNote.taxTotalMinor > 0 && vatPayableAccount
        ? [
            {
              tenantId: context.tenantId,
              accountId: vatPayableAccount.id,
              debitMinor: creditNote.taxTotalMinor,
              creditMinor: 0,
              partnerId: creditNote.customerId,
              memo: `Tax reversed for credit note ${creditNote.reference}`,
            },
          ]
        : []),
      {
        tenantId: context.tenantId,
        accountId: receivablesAccount.id,
        debitMinor: 0,
        creditMinor: creditNote.grandTotalMinor,
        partnerId: creditNote.customerId,
        memo: `Receivable reduced by credit note ${creditNote.reference}`,
      },
    ];

    this.assertBalancedJournal(lines);

    return tx.journal.create({
      data: {
        tenantId: context.tenantId,
        reference: `JRN-CN-${creditNote.reference}`,
        journalType: JournalType.AUTOMATIC,
        status: JournalStatus.POSTED,
        sourceType: JournalSourceType.CREDIT_NOTE,
        sourceId: creditNote.id,
        journalDate: creditNote.creditNoteDate,
        periodId: period.id,
        postedAt: new Date(),
        postedByUserId: context.userId,
        memo: `Credit note posting for ${creditNote.reference}`,
        lines: { create: lines },
      },
      include: this.journalInclude(),
    });
  }

  async createPostedSupplierBillJournal(
    context: TenantContext,
    bill: SupplierBillJournalInput,
    tx: Prisma.TransactionClient,
  ) {
    const existingJournal = await tx.journal.findFirst({
      where: {
        tenantId: context.tenantId,
        sourceType: JournalSourceType.BILL,
        sourceId: bill.id,
      },
    });

    if (existingJournal) {
      throw new BadRequestException('Supplier bill already has a ledger journal.');
    }

    const period = await this.findOpenPeriodForDate(context, bill.billDate, tx);
    const purchasesAccount = await this.findPostingAccount(context, 'PURCHASES_EXPENSE', tx);
    const accountsPayableAccount = await this.findPostingAccount(context, 'ACCOUNTS_PAYABLE', tx);
    // US sales tax can't be claimed back, so it is part of what the goods cost.
    const salesTax = await tx.supplierBillLine.aggregate({
      where: {
        tenantId: context.tenantId,
        supplierBillId: bill.id,
        taxCode: { taxType: TaxType.SALES_TAX },
      },
      _sum: { taxTotalMinor: true },
    });
    const costTaxMinor = salesTax._sum.taxTotalMinor ?? 0;
    const claimableTaxMinor = bill.taxTotalMinor - costTaxMinor;
    const inputVatAccount =
      claimableTaxMinor > 0 ? await this.findPostingAccount(context, 'INPUT_TAX', tx) : undefined;

    // Supplier bill posting creates the payable only; stock quantity already moved at receipt.
    const lines = [
      {
        tenantId: context.tenantId,
        accountId: purchasesAccount.id,
        debitMinor: bill.subtotalMinor + costTaxMinor,
        creditMinor: 0,
        partnerId: bill.supplierId,
        memo: `Purchases for supplier bill ${bill.reference}`,
      },
      ...(claimableTaxMinor > 0 && inputVatAccount
        ? [
            {
              tenantId: context.tenantId,
              accountId: inputVatAccount.id,
              debitMinor: claimableTaxMinor,
              creditMinor: 0,
              partnerId: bill.supplierId,
              memo: `Input VAT for supplier bill ${bill.reference}`,
            },
          ]
        : []),
      {
        tenantId: context.tenantId,
        accountId: accountsPayableAccount.id,
        debitMinor: 0,
        creditMinor: bill.grandTotalMinor,
        partnerId: bill.supplierId,
        memo: `Payable for supplier bill ${bill.reference}`,
      },
    ];

    this.assertBalancedJournal(lines);

    return tx.journal.create({
      data: {
        tenantId: context.tenantId,
        reference: `JRN-BILL-${bill.reference}`,
        journalType: JournalType.AUTOMATIC,
        status: JournalStatus.POSTED,
        sourceType: JournalSourceType.BILL,
        sourceId: bill.id,
        journalDate: bill.billDate,
        periodId: period.id,
        postedAt: new Date(),
        postedByUserId: context.userId,
        memo: `Supplier bill posting for ${bill.reference}`,
        lines: { create: lines },
      },
      include: this.journalInclude(),
    });
  }

  async createPostedSupplierPaymentJournal(
    context: TenantContext,
    payment: SupplierPaymentJournalInput,
    tx: Prisma.TransactionClient,
  ) {
    const existingJournal = await tx.journal.findFirst({
      where: {
        tenantId: context.tenantId,
        sourceType: JournalSourceType.PAYMENT,
        sourceId: payment.id,
      },
    });

    if (existingJournal) {
      throw new BadRequestException('Supplier payment already has a ledger journal.');
    }

    const period = await this.findOpenPeriodForDate(context, payment.paymentDate, tx);
    const accountsPayableAccount = await this.findPostingAccount(context, 'ACCOUNTS_PAYABLE', tx);
    const cashBankAccount = payment.bankAccountId
      ? await this.findBankLedgerAccount(context, payment.bankAccountId, tx)
      : await this.findPostingAccount(context, 'CASH_BANK', tx);

    // Supplier payments settle AP immediately; reconciliation later proves the bank statement match.
    const lines = [
      {
        tenantId: context.tenantId,
        accountId: accountsPayableAccount.id,
        debitMinor: payment.amountMinor,
        creditMinor: 0,
        partnerId: payment.supplierId,
        memo: `Payable settled by supplier payment ${payment.reference}`,
      },
      {
        tenantId: context.tenantId,
        accountId: cashBankAccount.id,
        debitMinor: 0,
        creditMinor: payment.amountMinor,
        partnerId: payment.supplierId,
        memo: `Cash paid for supplier payment ${payment.reference}`,
      },
    ];

    this.assertBalancedJournal(lines);

    return tx.journal.create({
      data: {
        tenantId: context.tenantId,
        reference: `JRN-SPAY-${payment.reference}`,
        journalType: JournalType.AUTOMATIC,
        status: JournalStatus.POSTED,
        sourceType: JournalSourceType.PAYMENT,
        sourceId: payment.id,
        journalDate: payment.paymentDate,
        periodId: period.id,
        postedAt: new Date(),
        postedByUserId: context.userId,
        memo: `Supplier payment posting for ${payment.reference}`,
        lines: { create: lines },
      },
      include: this.journalInclude(),
    });
  }

  private async buildJournalLineDrafts(
    context: TenantContext,
    lines: CreateManualJournalLineDto[],
    tx: Prisma.TransactionClient,
  ) {
    const accountIds = [...new Set(lines.map((line) => line.accountId))];
    const accounts = await tx.chartAccount.findMany({
      where: {
        id: { in: accountIds },
        tenantId: context.tenantId,
        isActive: true,
        isPosting: true,
      },
    });
    const accountsById = new Map(accounts.map((account) => [account.id, account]));

    return Promise.all(
      lines.map(async (line) => {
        if (!accountsById.has(line.accountId)) {
          throw new BadRequestException('Journal line account must be an active posting account.');
        }

        if (line.partnerId) {
          await this.assertTenantPartner(context, line.partnerId, tx);
        }

        if (line.productId) {
          await this.assertTenantProduct(context, line.productId, tx);
        }

        const debitMinor = assertMoneyMinor(line.debitMinor ?? 0, 'Journal debit');
        const creditMinor = assertMoneyMinor(line.creditMinor ?? 0, 'Journal credit');

        if (debitMinor <= 0 && creditMinor <= 0) {
          throw new BadRequestException('Journal line must have either a debit or credit amount.');
        }

        if (debitMinor > 0 && creditMinor > 0) {
          throw new BadRequestException('Journal line cannot have both debit and credit amounts.');
        }

        return {
          tenantId: context.tenantId,
          accountId: line.accountId,
          debitMinor,
          creditMinor,
          partnerId: line.partnerId,
          productId: line.productId,
          memo: line.memo,
        };
      }),
    );
  }

  private async findOpenPeriodForDate(
    context: TenantContext,
    journalDate: Date,
    tx: Prisma.TransactionClient,
  ) {
    // Period form dates are UTC calendar dates. Include the entire end date,
    // including generated documents whose journalDate contains a time.
    const accountingDay = new Date(journalDate);
    accountingDay.setUTCHours(0, 0, 0, 0);
    const period = await tx.accountingPeriod.findFirst({
      where: {
        tenantId: context.tenantId,
        periodStart: { lte: journalDate },
        periodEnd: { gte: accountingDay },
        status: { in: [AccountingPeriodStatus.OPEN, AccountingPeriodStatus.REOPENED] },
      },
    });

    if (!period) {
      throw new BadRequestException('No open accounting period covers this journal date.');
    }

    return period;
  }

  private async findPostingAccount(
    context: TenantContext,
    role: PostingAccountRole,
    tx: Prisma.TransactionClient,
  ) {
    const requirement = postingAccountRequirement(role)!;
    const mapping = await tx.financePostingAccountMapping.findUnique({
      where: { tenantId_role: { tenantId: context.tenantId, role } },
      include: { account: true },
    });
    const account = mapping?.account;
    if (
      !account ||
      account.tenantId !== context.tenantId ||
      !account.isActive ||
      !account.isPosting
    ) {
      throw new BadRequestException(
        `Configure ${requirement.name} in Finance setup before posting.`,
      );
    }

    if (account.accountType !== requirement.accountType) {
      throw new BadRequestException(
        `${requirement.name} must use a ${requirement.accountType} account before posting.`,
      );
    }

    return account;
  }

  private async findBankLedgerAccount(
    context: TenantContext,
    bankAccountId: string,
    tx: Prisma.TransactionClient,
  ) {
    const bankAccount = await tx.bankAccount.findFirst({
      where: { id: bankAccountId, tenantId: context.tenantId, isActive: true },
      include: { ledgerAccount: true },
    });

    if (!bankAccount) {
      throw new NotFoundException('Bank account not found for this tenant.');
    }

    if (
      !bankAccount.ledgerAccount ||
      !bankAccount.ledgerAccount.isActive ||
      !bankAccount.ledgerAccount.isPosting ||
      bankAccount.ledgerAccount.tenantId !== context.tenantId
    ) {
      throw new BadRequestException(
        'Bank account must be linked to an active posting ledger account.',
      );
    }

    return bankAccount.ledgerAccount;
  }

  private async assertMatchablePayment(
    context: TenantContext,
    line: {
      bankAccountId: string;
      direction: BankStatementLineDirection;
    },
    dto: MatchBankStatementLineDto,
    tx: Prisma.TransactionClient,
  ) {
    if (dto.matchedEntityType === BankReconciliationMatchedEntityType.CUSTOMER_PAYMENT) {
      if (line.direction !== BankStatementLineDirection.INFLOW) {
        throw new BadRequestException('Customer payments can only match bank statement inflows.');
      }

      const payment = await tx.customerPayment.findFirst({
        where: { id: dto.matchedEntityId, tenantId: context.tenantId },
      });

      if (!payment) {
        throw new NotFoundException('Customer payment not found for this tenant.');
      }

      if (payment.status === CustomerPaymentStatus.VOIDED) {
        throw new BadRequestException('This payment was reversed, so it cannot be matched.');
      }

      if (payment.bankAccountId && payment.bankAccountId !== line.bankAccountId) {
        throw new BadRequestException('Customer payment belongs to a different bank account.');
      }

      await this.assertEntityMatchAmountAvailable(
        context,
        BankReconciliationMatchedEntityType.CUSTOMER_PAYMENT,
        payment.id,
        payment.amountMinor,
        dto.amountMinor,
        tx,
      );
      return;
    }

    if (line.direction !== BankStatementLineDirection.OUTFLOW) {
      throw new BadRequestException('Supplier payments can only match bank statement outflows.');
    }

    const payment = await tx.supplierPayment.findFirst({
      where: { id: dto.matchedEntityId, tenantId: context.tenantId },
    });

    if (!payment) {
      throw new NotFoundException('Supplier payment not found for this tenant.');
    }

    if (payment.status === SupplierPaymentStatus.VOIDED) {
      throw new BadRequestException('This payment was reversed, so it cannot be matched.');
    }

    if (payment.bankAccountId && payment.bankAccountId !== line.bankAccountId) {
      throw new BadRequestException('Supplier payment belongs to a different bank account.');
    }

    await this.assertEntityMatchAmountAvailable(
      context,
      BankReconciliationMatchedEntityType.SUPPLIER_PAYMENT,
      payment.id,
      payment.amountMinor,
      dto.amountMinor,
      tx,
    );
  }

  private async getCustomerPaymentSuggestions(
    context: TenantContext,
    line: { bankAccountId: string; transactionDate: Date },
    remainingAmountMinor: number,
    dateWindow: Prisma.DateTimeFilter,
  ) {
    const payments = await this.prisma.customerPayment.findMany({
      where: {
        tenantId: context.tenantId,
        bankAccountId: line.bankAccountId,
        amountMinor: remainingAmountMinor,
        status: CustomerPaymentStatus.RECORDED,
        paymentDate: dateWindow,
      },
      include: { customer: true },
      orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
      take: 10,
    });

    const suggestions = [];
    for (const payment of payments) {
      const alreadyMatchedMinor = await this.matchedAmountForEntity(
        context,
        BankReconciliationMatchedEntityType.CUSTOMER_PAYMENT,
        payment.id,
      );

      const remainingPaymentAmountMinor = payment.amountMinor - alreadyMatchedMinor;
      if (remainingPaymentAmountMinor !== remainingAmountMinor) {
        continue;
      }

      suggestions.push({
        matchedEntityType: BankReconciliationMatchedEntityType.CUSTOMER_PAYMENT,
        matchedEntityId: payment.id,
        reference: payment.reference,
        partnerName: payment.customer.name,
        paymentDate: payment.paymentDate,
        amountMinor: payment.amountMinor,
        remainingPaymentAmountMinor,
        score: this.suggestionScore(line.transactionDate, payment.paymentDate),
      });
    }

    return suggestions;
  }

  private async getSupplierPaymentSuggestions(
    context: TenantContext,
    line: { bankAccountId: string; transactionDate: Date },
    remainingAmountMinor: number,
    dateWindow: Prisma.DateTimeFilter,
  ) {
    const payments = await this.prisma.supplierPayment.findMany({
      where: {
        tenantId: context.tenantId,
        bankAccountId: line.bankAccountId,
        amountMinor: remainingAmountMinor,
        status: SupplierPaymentStatus.RECORDED,
        paymentDate: dateWindow,
      },
      include: { supplier: true },
      orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
      take: 10,
    });

    const suggestions = [];
    for (const payment of payments) {
      const alreadyMatchedMinor = await this.matchedAmountForEntity(
        context,
        BankReconciliationMatchedEntityType.SUPPLIER_PAYMENT,
        payment.id,
      );

      const remainingPaymentAmountMinor = payment.amountMinor - alreadyMatchedMinor;
      if (remainingPaymentAmountMinor !== remainingAmountMinor) {
        continue;
      }

      suggestions.push({
        matchedEntityType: BankReconciliationMatchedEntityType.SUPPLIER_PAYMENT,
        matchedEntityId: payment.id,
        reference: payment.reference,
        partnerName: payment.supplier.name,
        paymentDate: payment.paymentDate,
        amountMinor: payment.amountMinor,
        remainingPaymentAmountMinor,
        score: this.suggestionScore(line.transactionDate, payment.paymentDate),
      });
    }

    return suggestions;
  }

  private async matchedAmountForEntity(
    context: TenantContext,
    matchedEntityType: BankReconciliationMatchedEntityType,
    matchedEntityId: string,
  ) {
    const existingMatches = await this.prisma.bankReconciliationMatch.aggregate({
      where: {
        tenantId: context.tenantId,
        matchedEntityType,
        matchedEntityId,
        status: BankReconciliationMatchStatus.ACCEPTED,
      },
      _sum: { amountMinor: true },
    });

    return existingMatches._sum.amountMinor ?? 0;
  }

  private async assertEntityMatchAmountAvailable(
    context: TenantContext,
    matchedEntityType: BankReconciliationMatchedEntityType,
    matchedEntityId: string,
    sourceAmountMinor: number,
    matchAmountMinor: number,
    tx: Prisma.TransactionClient,
  ) {
    const existingMatches = await tx.bankReconciliationMatch.aggregate({
      where: {
        tenantId: context.tenantId,
        matchedEntityType,
        matchedEntityId,
        status: BankReconciliationMatchStatus.ACCEPTED,
      },
      _sum: { amountMinor: true },
    });

    const alreadyMatchedMinor = existingMatches._sum.amountMinor ?? 0;
    if (alreadyMatchedMinor + matchAmountMinor > sourceAmountMinor) {
      throw new BadRequestException('Match amount exceeds the remaining payment amount.');
    }
  }

  private async refreshBankStatementStatus(
    context: TenantContext,
    statementId: string,
    tx: Prisma.TransactionClient,
  ) {
    const unmatchedCount = await tx.bankStatementLine.count({
      where: {
        tenantId: context.tenantId,
        bankStatementId: statementId,
        status: { not: BankReconciliationLineStatus.MATCHED },
      },
    });

    await tx.bankStatement.update({
      where: { id: statementId },
      data: {
        status:
          unmatchedCount === 0 ? BankStatementStatus.RECONCILED : BankStatementStatus.IMPORTED,
      },
    });
  }

  private nextBankStatementLineStatus(amountMinor: number, matchedAmountMinor: number) {
    if (matchedAmountMinor === 0) {
      return BankReconciliationLineStatus.UNMATCHED;
    }

    if (matchedAmountMinor === amountMinor) {
      return BankReconciliationLineStatus.MATCHED;
    }

    return BankReconciliationLineStatus.PARTIALLY_MATCHED;
  }

  private dateWindow(centerDate: Date, toleranceDays: number): Prisma.DateTimeFilter {
    const millisecondsPerDay = 24 * 60 * 60 * 1000;

    return {
      gte: new Date(centerDate.getTime() - toleranceDays * millisecondsPerDay),
      lte: new Date(centerDate.getTime() + toleranceDays * millisecondsPerDay),
    };
  }

  private suggestionScore(statementDate: Date, paymentDate: Date) {
    return Math.max(0, 100 - this.daysBetween(statementDate, paymentDate) * 5);
  }

  private daysBetween(startDate: Date, endDate: Date) {
    const millisecondsPerDay = 24 * 60 * 60 * 1000;
    const startUtc = Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth(),
      startDate.getUTCDate(),
    );
    const endUtc = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate());

    return Math.abs(Math.floor((endUtc - startUtc) / millisecondsPerDay));
  }

  private assertBalancedJournal(lines: Array<{ debitMinor: number; creditMinor: number }>) {
    const totals = lines.reduce(
      (total, line) => ({
        debitMinor: total.debitMinor + line.debitMinor,
        creditMinor: total.creditMinor + line.creditMinor,
      }),
      { debitMinor: 0, creditMinor: 0 },
    );

    if (totals.debitMinor <= 0 || totals.creditMinor <= 0) {
      throw new BadRequestException('Journal must contain debit and credit amounts.');
    }

    if (totals.debitMinor !== totals.creditMinor) {
      throw new BadRequestException('Journal debits and credits must balance before posting.');
    }
  }

  private isPostingPeriod(status: AccountingPeriodStatus) {
    return status === AccountingPeriodStatus.OPEN || status === AccountingPeriodStatus.REOPENED;
  }

  private assertDateOrder(startDate: Date, endDate: Date, message: string) {
    if (endDate < startDate) {
      throw new BadRequestException(message);
    }
  }

  private async tenantTransactionCurrency(
    context: TenantContext,
    tx: Prisma.TransactionClient,
    requestedCurrencyCode: string,
  ) {
    const tenant = await tx.tenant.findUnique({
      where: { id: context.tenantId },
      select: { baseCurrency: true },
    });

    return assertBaseCurrencyOnlyCurrency(requestedCurrencyCode, tenant?.baseCurrency ?? 'USD');
  }

  private async assertTenantPartner(
    context: TenantContext,
    partnerId: string,
    tx: Prisma.TransactionClient,
  ) {
    const partner = await tx.partner.findFirst({
      where: { id: partnerId, tenantId: context.tenantId },
    });

    if (!partner) {
      throw new NotFoundException('Journal partner not found for this tenant.');
    }
  }

  private async assertTenantProduct(
    context: TenantContext,
    productId: string,
    tx: Prisma.TransactionClient,
  ) {
    const product = await tx.product.findFirst({
      where: { id: productId, tenantId: context.tenantId },
    });

    if (!product) {
      throw new NotFoundException('Journal product not found for this tenant.');
    }
  }

  private journalInclude() {
    return {
      period: true,
      postedByUser: { select: { id: true, email: true, displayName: true } },
      reversalOfJournal: true,
      reversals: { select: { id: true, reference: true } },
      lines: { include: { account: true, partner: true, product: true } },
    };
  }

  private bankStatementInclude() {
    return {
      bankAccount: true,
      lines: {
        include: { matches: true },
        orderBy: [{ transactionDate: 'asc' as const }, { createdAt: 'asc' as const }],
      },
    };
  }

  private buildLedgerReportDateRange(query: LedgerReportQueryDto): LedgerReportDateRange {
    const startDate = query.startDate ? new Date(query.startDate) : undefined;
    const endDate = query.endDate ?? query.asOfDate;
    const resolvedEndDate = endDate ? new Date(endDate) : undefined;

    if (startDate && resolvedEndDate && startDate > resolvedEndDate) {
      throw new BadRequestException('Report start date cannot be after end date.');
    }

    if (!startDate && !resolvedEndDate) {
      return {};
    }

    // Finance reports read only posted journals; drafts are proposals, not ledger truth.
    return {
      journalDate: {
        ...(startDate ? { gte: startDate } : {}),
        ...(endDate ? { lt: startOfNextDay(endDate) } : {}),
      },
    };
  }

  private reportPeriod(query: LedgerReportQueryDto) {
    return {
      startDate: query.startDate ?? null,
      endDate: query.endDate ?? null,
      asOfDate: query.asOfDate ?? null,
    };
  }

  private async recordFinanceAudit(
    tx: Prisma.TransactionClient,
    context: TenantContext,
    entityId: string,
    action: string,
    metadata: Prisma.InputJsonValue,
  ) {
    await tx.auditEvent.create({
      data: {
        tenantId: context.tenantId,
        userId: context.userId,
        action,
        entityType: 'Finance',
        entityId,
        metadata,
      },
    });
  }
}
