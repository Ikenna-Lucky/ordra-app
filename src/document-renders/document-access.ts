import { DocumentRenderEntityType } from '@prisma/client';

export function documentPermission(type: DocumentRenderEntityType) {
  return type === 'PURCHASE_ORDER' || type === 'PURCHASE_RECEIPT'
    ? 'purchasing.orders.read'
    : 'sales.orders.read';
}
