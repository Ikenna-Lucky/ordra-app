import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AccessController } from '../src/access/access.controller';
import { AccessGuard } from '../src/access/access.guard';
import { AccessService } from '../src/access/access.service';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { PasswordService } from '../src/auth/password.service';
import { SessionTokenService } from '../src/auth/session-token.service';
import { SubscriptionAccessService } from '../src/auth/subscription-access.service';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/database/prisma.service';
import { MasterDataController } from '../src/master-data/master-data.controller';
import { MasterDataService } from '../src/master-data/master-data.service';
import { TenantsController } from '../src/tenants/tenants.controller';
import { TenantsService } from '../src/tenants/tenants.service';
import { administrationFixture } from './administration-fixture';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Repeated records through the API (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let token: string;
  let tenantId: string;

  beforeAll(async () => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    const audit = new AuditService(db);
    const passwords = new PasswordService();
    const tokens = new SessionTokenService();
    const module = await Test.createTestingModule({
      controllers: [TenantsController, MasterDataController, AccessController],
      providers: [
        AccessGuard,
        SubscriptionAccessService,
        { provide: AuthService, useValue: new AuthService(db, audit, passwords, tokens) },
        { provide: TenantsService, useValue: new TenantsService(db, audit, passwords) },
        { provide: MasterDataService, useValue: new MasterDataService(db, audit) },
        { provide: AccessService, useValue: new AccessService(db) },
        { provide: ConfigService, useValue: new ConfigService() },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${((app.getHttpServer() as Server).address() as AddressInfo).port}`;

    const plan = await prisma.platformPlan.create({
      data: { code: randomUUID(), name: 'QA', priceMinor: 0 },
    });
    tenantId = (
      await prisma.tenant.create({ data: { name: 'Repeated records QA', slug: randomUUID() } })
    ).id;
    await prisma.tenantSubscription.create({
      data: {
        tenantId,
        platformPlanId: plan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date('2099-01-01'),
      },
    });
    const admin = await administrationFixture(prisma, tenantId);
    token = tokens.createToken();
    await prisma.session.create({
      data: {
        tenantId,
        userId: admin.context.userId,
        membershipId: admin.member.id,
        tokenHash: tokens.hashToken(token),
        expiresAt: new Date('2099-01-01'),
      },
    });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  async function send(method: string, path: string, body: object) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: (await response.json()) as { id: string; code: string; message: string },
    };
  }

  const codeUsed = 'This code is already used. Enter a different code.';
  const nameUsed = 'This name is already used. Enter a different name.';

  it.each([
    ['branch', '/tenants/current/branches', {}, codeUsed],
    ['warehouse', '/tenants/current/warehouses', {}, codeUsed],
    ['unit', '/master-data/units', {}, codeUsed],
    ['category', '/master-data/product-categories', {}, codeUsed],
    ['customer', '/master-data/customers', {}, codeUsed],
    ['supplier', '/master-data/suppliers', {}, codeUsed],
    ['account', '/master-data/chart-accounts', { accountType: 'ASSET' }, codeUsed],
    [
      'tax code',
      '/master-data/tax-codes',
      { taxType: 'OTHER', ratePercent: 7, effectiveFrom: '2026-01-01' },
      codeUsed,
    ],
    ['price list', '/master-data/price-lists', {}, codeUsed],
    ['bank account', '/master-data/bank-accounts', { code: undefined }, nameUsed],
    ['role', '/access/roles', { code: undefined }, nameUsed],
  ])('says a repeated %s is already used', async (name, path, extra, message) => {
    const record = { name: `QA ${name}`, code: `QA-${name}`.replace(' ', '-'), ...extra };

    expect((await send('POST', path, record)).status).toBe(201);
    const repeated = await send('POST', path, record);

    expect(repeated.status).toBe(409);
    expect(repeated.body).toMatchObject({ code: 'ALREADY_EXISTS', message });
  });

  it('says a repeated product SKU is already used', async () => {
    const unit = await prisma.unitOfMeasure.create({
      data: { tenantId, code: 'EACH', name: 'Each' },
    });
    const product = { sku: 'QA-1', name: 'QA product', baseUnitId: unit.id };

    expect((await send('POST', '/master-data/products', product)).status).toBe(201);
    const repeated = await send('POST', '/master-data/products', product);

    expect(repeated.status).toBe(409);
    expect(repeated.body.message).toBe('This SKU is already used. Enter a different SKU.');
  });

  it('gives a general message when it is not a code or a name', async () => {
    const list = await send('POST', '/master-data/price-lists', { name: 'Shop', code: 'SHOP' });
    const unit = await prisma.unitOfMeasure.create({
      data: { tenantId, code: 'BOX', name: 'Box' },
    });
    const product = await prisma.product.create({
      data: { tenantId, sku: 'QA-2', name: 'QA product', baseUnitId: unit.id },
    });
    const path = `/master-data/price-lists/${list.body.id}/items`;
    const price = { productId: product.id, unitPriceMinor: 500, effectiveFrom: '2026-01-01' };

    expect((await send('POST', path, price)).status).toBe(201);
    const repeated = await send('POST', path, price);

    expect(repeated.status).toBe(409);
    expect(repeated.body.message).toBe(
      'This record already exists. Check the details and try again.',
    );
  });

  it('gives the same message when a change repeats another code', async () => {
    await send('POST', '/tenants/current/branches', { name: 'First', code: 'FIRST' });
    const second = await send('POST', '/tenants/current/branches', {
      name: 'Second',
      code: 'SECOND',
    });

    const changed = await send('PATCH', `/tenants/current/branches/${second.body.id}`, {
      code: 'FIRST',
    });

    expect(changed.status).toBe(409);
    expect(changed.body.message).toBe(codeUsed);
  });
});
