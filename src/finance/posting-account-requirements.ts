import { AccountType } from '@prisma/client';

// Roles are stable; suggested codes only help with initial setup and legacy backfill.
export const POSTING_ACCOUNT_REQUIREMENTS = [
  {
    role: 'CASH_BANK',
    suggestedCode: '1000',
    name: 'Cash or bank',
    accountType: AccountType.ASSET,
    usedFor: 'Payments without a linked bank account',
    conditional: true,
  },
  {
    role: 'ACCOUNTS_RECEIVABLE',
    suggestedCode: '1100',
    name: 'Accounts receivable',
    accountType: AccountType.ASSET,
    usedFor: 'Customer invoices, payments and credit notes',
    conditional: false,
  },
  {
    role: 'INPUT_TAX',
    suggestedCode: '1200',
    name: 'Input tax',
    accountType: AccountType.ASSET,
    usedFor: 'Taxed supplier bills',
    conditional: true,
  },
  {
    role: 'ACCOUNTS_PAYABLE',
    suggestedCode: '2000',
    name: 'Accounts payable',
    accountType: AccountType.LIABILITY,
    usedFor: 'Supplier bills and payments',
    conditional: false,
  },
  {
    role: 'TAX_PAYABLE',
    suggestedCode: '2100',
    name: 'Tax payable',
    accountType: AccountType.LIABILITY,
    usedFor: 'Taxed customer invoices and credit notes',
    conditional: true,
  },
  {
    role: 'SALES_REVENUE',
    suggestedCode: '4000',
    name: 'Sales revenue',
    accountType: AccountType.INCOME,
    usedFor: 'Customer invoices',
    conditional: false,
  },
  {
    role: 'SALES_RETURNS',
    suggestedCode: '4100',
    name: 'Sales returns',
    accountType: AccountType.INCOME,
    usedFor: 'Customer credit notes',
    conditional: false,
  },
  {
    role: 'PURCHASES_EXPENSE',
    suggestedCode: '5000',
    name: 'Purchases or expense',
    accountType: AccountType.EXPENSE,
    usedFor: 'Supplier bills',
    conditional: false,
  },
] as const;

export type PostingAccountRole = (typeof POSTING_ACCOUNT_REQUIREMENTS)[number]['role'];

export function postingAccountRequirement(role: string) {
  return POSTING_ACCOUNT_REQUIREMENTS.find((requirement) => requirement.role === role);
}
