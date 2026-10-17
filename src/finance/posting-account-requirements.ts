import { AccountType } from '@prisma/client';

// Keep this registry aligned with the accounts used by automatic journals.
export const POSTING_ACCOUNT_REQUIREMENTS = [
  { code: '1000', name: 'Cash or bank', accountType: AccountType.ASSET, usedFor: 'Payments without a linked bank account', conditional: true },
  { code: '1100', name: 'Accounts receivable', accountType: AccountType.ASSET, usedFor: 'Customer invoices, payments and credit notes', conditional: false },
  { code: '1200', name: 'Input tax', accountType: AccountType.ASSET, usedFor: 'Taxed supplier bills', conditional: true },
  { code: '2000', name: 'Accounts payable', accountType: AccountType.LIABILITY, usedFor: 'Supplier bills and payments', conditional: false },
  { code: '2100', name: 'Tax payable', accountType: AccountType.LIABILITY, usedFor: 'Taxed customer invoices and credit notes', conditional: true },
  { code: '4000', name: 'Sales revenue', accountType: AccountType.INCOME, usedFor: 'Customer invoices', conditional: false },
  { code: '4100', name: 'Sales returns', accountType: AccountType.INCOME, usedFor: 'Customer credit notes', conditional: false },
  { code: '5000', name: 'Purchases or expense', accountType: AccountType.EXPENSE, usedFor: 'Supplier bills', conditional: false },
] as const;

export function postingAccountRequirement(code: string) {
  return POSTING_ACCOUNT_REQUIREMENTS.find((requirement) => requirement.code === code);
}
