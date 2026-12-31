import { IsIn, IsOptional } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto';

export const purchaseOrderViews = ['all', 'approve', 'receive', 'received', 'stopped'] as const;
export type PurchaseOrderView = (typeof purchaseOrderViews)[number];

export class SearchPurchaseOrdersQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(purchaseOrderViews)
  view?: PurchaseOrderView;
}
