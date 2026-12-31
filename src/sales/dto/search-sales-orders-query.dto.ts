import { IsIn, IsOptional } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto';

export const salesOrderViews = [
  'all',
  'approve',
  'reserve',
  'dispatch',
  'invoice',
  'payment',
] as const;
export type SalesOrderView = (typeof salesOrderViews)[number];

export class SearchSalesOrdersQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(salesOrderViews)
  view?: SalesOrderView;
}
