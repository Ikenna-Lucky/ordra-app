import { AccountType, Prisma } from '@prisma/client';
import { POSTING_ACCOUNT_REQUIREMENTS } from './posting-account-requirements';

// An accountant must check this list before real customers use it.
// Accounts in POSTING_ACCOUNT_REQUIREMENTS are added too, and connected to posting.
const OTHER_ACCOUNTS = [
  { code: '1300', name: 'Inventory', accountType: AccountType.ASSET },
  { code: '2050', name: 'Goods received, not billed', accountType: AccountType.LIABILITY },
  { code: '3000', name: "Owner's equity", accountType: AccountType.EQUITY },
  { code: '3100', name: 'Retained earnings', accountType: AccountType.EQUITY },
  { code: '3900', name: 'Opening balance', accountType: AccountType.EQUITY },
  { code: '5100', name: 'Cost of goods sold', accountType: AccountType.EXPENSE },
  { code: '5200', name: 'Stock loss', accountType: AccountType.EXPENSE },
  { code: '6000', name: 'General expenses', accountType: AccountType.EXPENSE },
  { code: '6100', name: 'Bank charges', accountType: AccountType.EXPENSE },
];

// Adds only what is missing. It never changes an account or a connection that already exists.
export async function addStandardAccounts(tx: Prisma.TransactionClient, tenantId: string) {
  const connected = await tx.financePostingAccountMapping.findMany({ where: { tenantId } });
  const missing = POSTING_ACCOUNT_REQUIREMENTS.filter(
    ({ role }) => !connected.some((mapping) => mapping.role === role),
  );

  const added = await tx.chartAccount.createMany({
    data: [
      ...missing.map(({ suggestedCode, name, accountType }) => ({
        code: suggestedCode,
        name,
        accountType,
      })),
      ...OTHER_ACCOUNTS,
    ].map((account) => ({ ...account, tenantId })),
    skipDuplicates: true,
  });

  // A business may already use one of these codes for another kind of account. Leave that one alone.
  const accounts = await tx.chartAccount.findMany({
    where: { tenantId, isActive: true, isPosting: true },
  });
  const connections = missing.flatMap(({ role, suggestedCode, accountType }) => {
    const account = accounts.find(
      (item) => item.code === suggestedCode && item.accountType === accountType,
    );
    return account ? [{ tenantId, role, accountId: account.id }] : [];
  });
  const linked = await tx.financePostingAccountMapping.createMany({
    data: connections,
    skipDuplicates: true,
  });

  return { accountsAdded: added.count, rolesConnected: linked.count };
}
