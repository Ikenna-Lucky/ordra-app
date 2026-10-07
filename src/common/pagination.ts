const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 50;

export type PaginationQuery = {
  page?: number;
  pageSize?: number;
  take?: number;
};

export type PaginatedResponse<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export function paginationFromQuery(query: PaginationQuery) {
  const page = query.page ?? DEFAULT_PAGE;
  const pageSize = query.pageSize ?? query.take ?? DEFAULT_PAGE_SIZE;

  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
    take: pageSize,
  };
}

export function paginatedResponse<T>(
  items: T[],
  pagination: { page: number; pageSize: number },
  total: number,
): PaginatedResponse<T> {
  return {
    items,
    page: pagination.page,
    pageSize: pagination.pageSize,
    total,
    totalPages: Math.ceil(total / pagination.pageSize),
  };
}
