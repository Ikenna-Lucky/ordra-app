import { SavedReportKey } from '@prisma/client';

export function reportPermissions(key: SavedReportKey): string[] {
  switch (key) {
    case 'STOCK_AVAILABILITY':
      return ['inventory.read'];
    case 'STOCK_VALUATION':
      return ['inventory.read', 'finance.ledger.read'];
    case 'SALES_CONTROL_SUMMARY':
    case 'SALES_FULFILMENT_EXCEPTIONS':
    case 'RECEIVABLES_AGING':
    case 'SHIPPED_NOT_INVOICED':
      return ['sales.orders.read'];
    case 'PURCHASING_CONTROL_SUMMARY':
    case 'PURCHASING_EXCEPTIONS':
    case 'PAYABLES_AGING':
      return ['purchasing.orders.read'];
    case 'TRIAL_BALANCE':
    case 'ACCOUNT_LEDGER':
    case 'CASH_NOT_RECONCILED':
      return ['finance.ledger.read'];
  }
}
