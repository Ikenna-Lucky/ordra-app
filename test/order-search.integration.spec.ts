import { Prisma, PrismaClient } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { FinanceService } from '../src/finance/finance.service';
import { SearchPurchaseOrdersQueryDto } from '../src/purchasing/dto/search-purchase-orders-query.dto';
import { PurchasingService } from '../src/purchasing/purchasing.service';
import { SearchSalesOrdersQueryDto } from '../src/sales/dto/search-sales-orders-query.dto';
import { SalesService } from '../src/sales/sales.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Searching orders (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let purchasing: PurchasingService;
  let sales: SalesService;

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    const finance = new FinanceService(db);
    purchasing = new PurchasingService(db, finance);
    sales = new SalesService(db, finance);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function shop() {
    const { id: tenantId } = await prisma.tenant.create({
      data: { name: 'Order search QA', slug: randomUUID() },
    });
    const context = {
      tenantId,
      locationAccess: { allLocations: true, branchIds: [], warehouseIds: [] },
    };
    const branch = await prisma.branch.create({ data: { tenantId, code: 'A', name: 'A' } });
    const [first, second] = await Promise.all(
      ['A1', 'A2'].map((code) =>
        prisma.warehouse.create({ data: { tenantId, branchId: branch.id, code, name: code } }),
      ),
    );
    const [bright, hill] = await Promise.all(
      [
        { name: 'Bright Co', code: 'CUS-77' },
        { name: 'Hill Shop', code: 'HILL' },
      ].map((data) => prisma.partner.create({ data: { ...data, tenantId, partnerType: 'BOTH' } })),
    );
    const place = { tenantId, branchId: branch.id, warehouseId: first.id };
    const addSales = (rows: Array<Partial<Prisma.SalesOrderCreateManyInput>>) =>
      prisma.salesOrder.createMany({
        data: rows.map((row, index) => ({
          ...place,
          customerId: bright.id,
          reference: `SO-${index}`,
          ...row,
        })),
      });
    const addPurchases = (rows: Array<Partial<Prisma.PurchaseOrderCreateManyInput>>) =>
      prisma.purchaseOrder.createMany({
        data: rows.map((row, index) => ({
          ...place,
          supplierId: bright.id,
          reference: `PO-${index}`,
          ...row,
        })),
      });
    return { context, tenantId, branch, first, second, bright, hill, addSales, addPurchases };
  }

  const names = (result: { items: Array<{ reference: string }> }) =>
    result.items.map((item) => item.reference);

  it('sends 50 at a time, newest first, without repeating or losing an order', async () => {
    const { context, addSales, addPurchases } = await shop();
    // The same time on every order, so only the id can keep the pages apart.
    const createdAt = new Date('2026-12-01');
    const rows = (prefix: string) => [
      ...Array.from({ length: 119 }, (_, index) => ({
        reference: `${prefix}-${index}`,
        createdAt,
      })),
      { reference: `${prefix}-NEW`, createdAt: new Date('2026-12-02') },
    ];
    await addSales(rows('SO'));
    await addPurchases(rows('PO'));

    for (const service of [sales, purchasing]) {
      const pages = await Promise.all(
        [1, 2, 3, 4].map((page) => service.searchOrders(context, { page })),
      );
      expect(pages.map((page) => page.items.length)).toEqual([50, 50, 20, 0]);
      expect(pages[0]).toMatchObject({ page: 1, pageSize: 50, total: 120, totalPages: 3 });
      expect(names(pages[0])[0]).toMatch(/NEW$/);
      expect(new Set(pages.flatMap(names)).size).toBe(120);
    }
  });

  it('finds an order by its number, or the name or code of the customer or supplier', async () => {
    const { context, hill, addSales, addPurchases } = await shop();
    await addSales([{ reference: 'SO-000041' }, { reference: 'SO-000052', customerId: hill.id }]);
    await addPurchases([
      { reference: 'PO-000041' },
      { reference: 'PO-000052', supplierId: hill.id },
    ]);

    for (const [search, number] of [
      ['0041', '000041'],
      ['bright', '000041'],
      ['cus-77', '000041'],
      ['HILL sh', '000052'],
    ]) {
      expect(names(await sales.searchOrders(context, { search }))).toEqual([`SO-${number}`]);
      expect(names(await purchasing.searchOrders(context, { search }))).toEqual([`PO-${number}`]);
    }
    expect(await sales.searchOrders(context, { search: 'nobody' })).toMatchObject({
      items: [],
      total: 0,
    });
  });

  it('sorts sales orders into the work that is waiting', async () => {
    const { context, tenantId, first, bright, addSales } = await shop();
    await addSales([
      { reference: 'DRAFT' },
      { reference: 'APPROVE', status: 'AWAITING_APPROVAL', approvalStatus: 'PENDING' },
      { reference: 'RESERVE', status: 'APPROVED' },
      { reference: 'SHORT', status: 'APPROVED', reservationStatus: 'SHORTAGE' },
      { reference: 'SEND', status: 'APPROVED', reservationStatus: 'RESERVED' },
      ...['TO-INVOICE', 'DRAFT-INVOICE', 'UNPAID', 'PAID'].map((reference) => ({
        reference,
        status: 'FULFILLED' as const,
        reservationStatus: 'RELEASED' as const,
      })),
      { reference: 'STOPPED', status: 'CANCELLED', reservationStatus: 'SHORTAGE' },
    ]);
    for (const [reference, status, outstandingMinor] of [
      ['TO-INVOICE', null, 0],
      ['DRAFT-INVOICE', 'DRAFT', 100],
      ['UNPAID', 'POSTED', 100],
      ['PAID', 'POSTED', 0],
    ] as const) {
      const { id: salesOrderId } = await prisma.salesOrder.findFirstOrThrow({
        where: { tenantId, reference },
      });
      const dispatch = await prisma.dispatch.create({
        data: { tenantId, salesOrderId, warehouseId: first.id, reference: `D-${reference}` },
      });
      if (status)
        await prisma.invoice.create({
          data: {
            tenantId,
            salesOrderId,
            customerId: bright.id,
            dispatchId: dispatch.id,
            reference: `I-${reference}`,
            dueDate: new Date(),
            status,
            outstandingMinor,
          },
        });
    }

    const expected = {
      approve: ['APPROVE'],
      reserve: ['RESERVE', 'SHORT'],
      dispatch: ['SEND'],
      invoice: ['DRAFT-INVOICE', 'TO-INVOICE'],
      payment: ['UNPAID'],
    } as const;
    for (const view of ['approve', 'reserve', 'dispatch', 'invoice', 'payment'] as const) {
      const result = await sales.searchOrders(context, { view });
      expect([view, names(result).sort()]).toEqual([view, expected[view]]);
    }
    // The counts are for the whole list, not only the search.
    expect((await sales.searchOrders(context, { search: 'PAID' })).counts).toEqual({
      all: 10,
      approve: 1,
      reserve: 2,
      dispatch: 1,
      invoice: 2,
      payment: 1,
    });
  });

  it('sorts purchase orders into the work that is waiting', async () => {
    const { context, addPurchases } = await shop();
    await addPurchases(
      (
        [
          'DRAFT',
          'AWAITING_APPROVAL',
          'APPROVED',
          'PARTIALLY_RECEIVED',
          'RECEIVED',
          'CANCELLED',
          'CLOSED',
          'REJECTED',
        ] as const
      ).map((status) => ({ reference: status, status })),
    );
    const expected = {
      approve: ['AWAITING_APPROVAL'],
      receive: ['APPROVED', 'PARTIALLY_RECEIVED'],
      received: ['RECEIVED'],
      stopped: ['CANCELLED', 'CLOSED', 'REJECTED'],
    } as const;
    for (const view of ['approve', 'receive', 'received', 'stopped'] as const) {
      const result = await purchasing.searchOrders(context, { view });
      expect([view, names(result).sort()]).toEqual([view, expected[view]]);
    }
    expect((await purchasing.searchOrders(context, {})).total).toBe(8);
  });

  it('never shows another workspace, or a warehouse the person cannot open', async () => {
    const mine = await shop();
    const other = await shop();
    for (const { addSales, addPurchases, second } of [mine, other]) {
      await addSales([{ reference: 'SO-1' }, { reference: 'SO-2', warehouseId: second.id }]);
      await addPurchases([{ reference: 'PO-1' }, { reference: 'PO-2', warehouseId: second.id }]);
    }
    const limited = {
      ...mine.context,
      locationAccess: {
        allLocations: false,
        branchIds: [mine.branch.id],
        warehouseIds: [mine.second.id],
      },
    };

    expect((await sales.searchOrders(mine.context, { search: 'bright' })).total).toBe(2);
    expect((await purchasing.searchOrders(mine.context, { search: 'bright' })).total).toBe(2);
    const found = await sales.searchOrders(limited, { search: 'bright' });
    expect(names(found)).toEqual(['SO-2']);
    expect(found.counts.all).toBe(1);
    expect(names(await purchasing.searchOrders(limited, { search: 'bright' }))).toEqual(['PO-2']);
  });

  it('checks what the page sends', () => {
    for (const dto of [SearchSalesOrdersQueryDto, SearchPurchaseOrdersQueryDto]) {
      const errors = (query: object) =>
        validateSync(plainToInstance<object, object>(dto, query)).map((error) => error.property);
      expect(errors({})).toEqual([]);
      expect(errors({ page: '2', pageSize: '50', search: 'a', view: 'approve' })).toEqual([]);
      expect(errors({ page: '0' })).toEqual(['page']);
      expect(errors({ page: 'x' })).toEqual(['page']);
      expect(errors({ pageSize: '101' })).toEqual(['pageSize']);
      expect(errors({ search: 'a'.repeat(121) })).toEqual(['search']);
      expect(errors({ search: ['a', 'b'] })).toEqual(['search']);
      expect(errors({ view: 'toString' })).toEqual(['view']);
    }
    expect(plainToInstance(SearchSalesOrdersQueryDto, { search: '  SO-1 ' }).search).toBe('SO-1');
  });
});
