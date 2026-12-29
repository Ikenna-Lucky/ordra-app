import { ProductType } from '@prisma/client';

// Services and non-stock items can't be received or invoiced correctly yet.
export const allowedProductTypes: ProductType[] = [ProductType.STOCKED];
export const productTypeMessage = 'Only physical goods can be added for now.';
