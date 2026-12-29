import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AccessGuard } from '../src/access/access.guard';
import { AuditService } from '../src/audit/audit.service';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { LoginThrottleGuard } from '../src/auth/login-throttle.guard';
import { PasswordService } from '../src/auth/password.service';
import { SessionTokenService } from '../src/auth/session-token.service';
import { SubscriptionAccessService } from '../src/auth/subscription-access.service';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/database/prisma.service';
import { DocumentRendersController } from '../src/document-renders/document-renders.controller';
import { DocumentRendersService } from '../src/document-renders/document-renders.service';
import { ExportsController } from '../src/exports/exports.controller';
import { ExportsService } from '../src/exports/exports.service';
import { ExportWorkerService } from '../src/exports/export-worker.service';
import { FilesController } from '../src/files/files.controller';
import { FilesService } from '../src/files/files.service';
import { OperationsController } from '../src/operations/operations.controller';
import { OperationsService } from '../src/operations/operations.service';
import { PlatformAuthController } from '../src/platform-auth/platform-auth.controller';
import { PlatformAuthService } from '../src/platform-auth/platform-auth.service';
import { ReportsController } from '../src/reports/reports.controller';
import { ReportsService } from '../src/reports/reports.service';
import { administrationFixture } from './administration-fixture';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Step 2 security boundaries (PostgreSQL and HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let url: string;
  let tenantId: string;
  let owner: Awaited<ReturnType<typeof administrationFixture>>;
  let colleague: typeof owner;
  let ownerToken: string;
  let colleagueToken: string;
  const tokens = new SessionTokenService();
  const passwords = new PasswordService();
  const signer = jest
    .fn()
    .mockResolvedValue({ downloadUrl: 'https://storage.example/signed', provider: 'test' });

  beforeAll(async () => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    const module = await Test.createTestingModule({
      controllers: [
        ReportsController,
        DocumentRendersController,
        FilesController,
        ExportsController,
        OperationsController,
        AuthController,
        PlatformAuthController,
      ],
      providers: [
        AccessGuard,
        LoginThrottleGuard,
        SubscriptionAccessService,
        { provide: PrismaService, useValue: db },
        {
          provide: AuthService,
          useValue: new AuthService(db, new AuditService(db), passwords, tokens),
        },
        { provide: PasswordResetService, useValue: {} },
        { provide: PlatformAuthService, useValue: new PlatformAuthService(db, passwords, tokens) },
        { provide: ReportsService, useValue: new ReportsService(db) },
        { provide: DocumentRendersService, useValue: new DocumentRendersService(db) },
        {
          provide: FilesService,
          useValue: new FilesService(db, { createDownloadUrl: signer } as never),
        },
        { provide: ExportsService, useValue: new ExportsService(db) },
        { provide: OperationsService, useValue: new OperationsService(db, {} as never) },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${((app.getHttpServer() as Server).address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    signer.mockClear();
    const tenant = await prisma.tenant.create({
      data: { name: 'Security QA', slug: randomUUID() },
    });
    tenantId = tenant.id;
    owner = await administrationFixture(prisma, tenantId);
    colleague = await administrationFixture(prisma, tenantId);
    const plan = await prisma.platformPlan.create({
      data: { code: randomUUID(), name: 'QA', priceMinor: 0 },
    });
    await prisma.tenantSubscription.create({
      data: {
        tenantId,
        platformPlanId: plan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date('2099-01-01'),
      },
    });
    async function session(actor: typeof owner) {
      const token = tokens.createToken();
      await prisma.session.create({
        data: {
          tenantId,
          userId: actor.context.userId,
          membershipId: actor.member.id,
          tokenHash: tokens.hashToken(token),
          expiresAt: new Date('2099-01-01'),
        },
      });
      return token;
    }
    ownerToken = await session(owner);
    colleagueToken = await session(colleague);
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  async function request(path: string, method = 'GET', body?: unknown, token = ownerToken) {
    return fetch(url + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function saved(isShared = false) {
    return prisma.savedReport.create({
      data: {
        tenantId,
        name: randomUUID(),
        reportKey: 'STOCK_AVAILABILITY',
        isShared,
        createdByUserId: owner.context.userId,
        filtersJson: { secret: 'private filter' },
      },
    });
  }

  async function artifact(reportId: string) {
    const job = await prisma.backgroundJob.create({
      data: {
        tenantId,
        jobType: 'REPORT',
        createdByUserId: owner.context.userId,
        payloadJson: { secret: 'private filter' },
      },
    });
    const file = await prisma.storedFile.create({
      data: {
        tenantId,
        storageKey: randomUUID(),
        fileName: 'report.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 12,
        visibility: 'TENANT_PRIVATE',
        createdByUserId: owner.context.userId,
      },
    });
    const snapshot = await prisma.reportSnapshot.create({
      data: {
        tenantId,
        savedReportId: reportId,
        reportKey: 'STOCK_AVAILABILITY',
        status: 'COMPLETED',
        jobId: job.id,
        fileId: file.id,
        requestedByUserId: owner.context.userId,
        expiresAt: new Date('2099-01-01'),
      },
    });
    return { file, snapshot, job };
  }

  it('hides private reports and snapshots, including job-console and file access, from another tenant administrator', async () => {
    const report = await saved();
    const { file, snapshot, job } = await artifact(report.id);
    expect(
      await (await request('/reports/saved', 'GET', undefined, colleagueToken)).json(),
    ).toEqual([]);
    for (const [path, method, body] of [
      [`/reports/saved/${report.id}`, 'GET', undefined],
      [`/reports/saved/${report.id}`, 'PATCH', { name: 'Stolen' }],
      [`/reports/saved/${report.id}/archive`, 'POST', {}],
      [`/reports/saved/${report.id}/snapshots`, 'GET', undefined],
      [`/reports/saved/${report.id}/snapshots`, 'POST', {}],
      [`/reports/snapshots/${snapshot.id}`, 'GET', undefined],
      [`/files/${file.id}/download-url`, 'GET', undefined],
      [`/operations/jobs/${job.id}`, 'GET', undefined],
    ] as const)
      expect((await request(path, method, body, colleagueToken)).status).toBe(404);
    expect(signer).not.toHaveBeenCalled();
    expect(await prisma.auditEvent.count({ where: { tenantId } })).toBe(0);
    expect(
      await (await request('/operations/jobs', 'GET', undefined, colleagueToken)).json(),
    ).toMatchObject({ items: [], total: 0 });
    expect((await request(`/reports/saved/${report.id}`)).status).toBe(200);
    expect((await request(`/files/${file.id}/download-url`)).status).toBe(200);
  });

  it('lets colleagues read shared reports but only the owner can edit or change sharing', async () => {
    const report = await saved(true);
    const { file } = await artifact(report.id);
    expect(
      (await request(`/reports/saved/${report.id}`, 'GET', undefined, colleagueToken)).status,
    ).toBe(200);
    expect(
      (await request(`/reports/saved/${report.id}`, 'PATCH', { isShared: false }, colleagueToken))
        .status,
    ).toBe(404);
    expect(
      (await request(`/reports/saved/${report.id}/archive`, 'POST', {}, colleagueToken)).status,
    ).toBe(404);
    expect(
      (await request(`/files/${file.id}/download-url`, 'GET', undefined, colleagueToken)).status,
    ).toBe(200);
    expect(
      (await request(`/reports/saved/${report.id}`, 'PATCH', { isShared: false })).status,
    ).toBe(200);
    expect(
      (await request(`/files/${file.id}/download-url`, 'GET', undefined, colleagueToken)).status,
    ).toBe(404);
    expect(
      (
        await request(
          '/reports/saved',
          'POST',
          { name: report.name, reportKey: 'STOCK_AVAILABILITY' },
          colleagueToken,
        )
      ).status,
    ).toBe(201);
  });

  it('requires source permissions for document requests and downloads, and denies private files to nonowners', async () => {
    await prisma.rolePermission.deleteMany({
      where: { roleId: colleague.role.id, permission: { key: 'sales.orders.read' } },
    });
    expect(
      (
        await request(
          '/document-renders',
          'POST',
          { entityType: 'INVOICE', entityId: randomUUID() },
          colleagueToken,
        )
      ).status,
    ).toBe(403);
    const job = await prisma.backgroundJob.create({
      data: { tenantId, jobType: 'DOCUMENT_RENDER' },
    });
    const file = await prisma.storedFile.create({
      data: {
        tenantId,
        storageKey: randomUUID(),
        fileName: 'invoice.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 12,
        visibility: 'DOCUMENT',
        createdByUserId: owner.context.userId,
      },
    });
    const render = await prisma.documentRender.create({
      data: {
        tenantId,
        entityType: 'INVOICE',
        entityId: randomUUID(),
        status: 'RENDERED',
        jobId: job.id,
        fileId: file.id,
      },
    });
    expect(
      (await request(`/document-renders/${render.id}`, 'GET', undefined, colleagueToken)).status,
    ).toBe(403);
    expect(
      await (await request('/document-renders', 'GET', undefined, colleagueToken)).json(),
    ).toEqual([]);
    expect(
      (await request(`/files/${file.id}/download-url`, 'GET', undefined, colleagueToken)).status,
    ).toBe(403);
    expect(signer).not.toHaveBeenCalled();
    expect((await request(`/files/${file.id}/download-url`)).status).toBe(200);
    await prisma.storedFile.update({ where: { id: file.id }, data: { visibility: 'PRIVATE' } });
    expect(
      (await request(`/files/${file.id}/download-url`, 'GET', undefined, colleagueToken)).status,
    ).toBe(404);
  });

  it('requires the underlying report permissions for snapshot requests, files and job details', async () => {
    const report = await saved(true);
    const { snapshot, file, job } = await artifact(report.id);
    await prisma.rolePermission.deleteMany({
      where: {
        roleId: colleague.role.id,
        permission: { key: 'inventory.read' },
      },
    });
    expect(
      (await request(`/reports/snapshots/${snapshot.id}`, 'GET', undefined, colleagueToken)).status,
    ).toBe(403);
    expect(
      (await request(`/reports/saved/${report.id}/snapshots`, 'POST', {}, colleagueToken)).status,
    ).toBe(403);
    expect(
      await (
        await request(`/reports/saved/${report.id}/snapshots`, 'GET', undefined, colleagueToken)
      ).json(),
    ).toEqual([]);
    expect(
      (await request(`/files/${file.id}/download-url`, 'GET', undefined, colleagueToken)).status,
    ).toBe(403);
    expect(
      (await request(`/operations/jobs/${job.id}`, 'GET', undefined, colleagueToken)).status,
    ).toBe(404);
    expect(signer).not.toHaveBeenCalled();
  });

  it('requires portability permission for full tenant exports and rechecks download permissions', async () => {
    await prisma.rolePermission.deleteMany({
      where: { roleId: colleague.role.id, permission: { key: 'operations.data_export.manage' } },
    });
    expect(
      (
        await request(
          '/exports',
          'POST',
          { exportType: 'TENANT_EXPORT', subject: 'Denied' },
          colleagueToken,
        )
      ).status,
    ).toBe(403);
    expect(await prisma.exportJob.count({ where: { tenantId } })).toBe(0);
    const queuedJob = await prisma.backgroundJob.create({
      data: {
        tenantId,
        jobType: 'EXPORT',
        status: 'RUNNING',
        createdByUserId: colleague.context.userId,
      },
    });
    await prisma.exportJob.create({
      data: {
        tenantId,
        jobId: queuedJob.id,
        exportType: 'TENANT_EXPORT',
        subject: 'Revoked export',
      },
    });
    const storage = { assertPersistentStorageConfigured: jest.fn(), putObject: jest.fn() };
    const worker = new ExportWorkerService(
      prisma as PrismaService,
      {} as never,
      storage as never,
      {} as never,
    );
    await expect(worker.processExportJob(queuedJob)).rejects.toThrow('required export permission');
    expect(storage.putObject).not.toHaveBeenCalled();
    expect(
      (await prisma.exportJob.findFirstOrThrow({ where: { jobId: queuedJob.id } })).status,
    ).toBe('FAILED');
    const job = await prisma.backgroundJob.create({
      data: { tenantId, jobType: 'EXPORT', status: 'COMPLETED', resultJson: { persisted: true } },
    });
    const file = await prisma.storedFile.create({
      data: {
        tenantId,
        storageKey: randomUUID(),
        fileName: 'tenant.json',
        mimeType: 'application/json',
        sizeBytes: 12,
        visibility: 'EXPORT',
      },
    });
    await prisma.exportJob.create({
      data: {
        tenantId,
        jobId: job.id,
        exportType: 'TENANT_EXPORT',
        subject: 'Portability',
        status: 'COMPLETED',
        fileId: file.id,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect(
      (await request(`/files/${file.id}/download-url`, 'GET', undefined, colleagueToken)).status,
    ).toBe(403);
    expect((await request(`/files/${file.id}/download-url`)).status).toBe(200);
    await prisma.rolePermission.deleteMany({
      where: { roleId: owner.role.id, permission: { key: 'operations.data_export.manage' } },
    });
    expect((await request(`/files/${file.id}/download-url`)).status).toBe(403);
    expect(signer).toHaveBeenCalledTimes(1);
  });

  it('keeps cross-tenant report, file and document IDs inaccessible', async () => {
    const other = await prisma.tenant.create({ data: { name: 'Other', slug: randomUUID() } });
    const report = await prisma.savedReport.create({
      data: {
        tenantId: other.id,
        name: 'Other report',
        reportKey: 'TRIAL_BALANCE',
        isShared: true,
      },
    });
    expect((await request(`/reports/saved/${report.id}`)).status).toBe(404);
    expect(
      (
        await request('/document-renders', 'POST', {
          entityType: 'INVOICE',
          entityId: randomUUID(),
        })
      ).status,
    ).toBe(404);
    const file = await prisma.storedFile.create({
      data: {
        tenantId: other.id,
        storageKey: randomUUID(),
        fileName: 'other',
        mimeType: 'text/plain',
        sizeBytes: 1,
      },
    });
    expect((await request(`/files/${file.id}/download-url`)).status).toBe(404);
    expect(signer).not.toHaveBeenCalled();
  });

  it('limits concurrent tenant login attempts across connections and permits attempts after expiry', async () => {
    await prisma.loginThrottle.deleteMany();
    const email = `${randomUUID()}@example.test`;
    const body = { tenantSlug: randomUUID(), email, password: 'wrong-password' };
    const responses = await Promise.all(
      Array.from({ length: 18 }, () => request('/auth/login', 'POST', body)),
    );
    expect(responses.filter((response) => response.status === 401)).toHaveLength(10);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(8);
    expect(
      Number(responses.find((response) => response.status === 429)!.headers.get('retry-after')),
    ).toBeGreaterThan(0);
    expect(
      (await request('/auth/login', 'POST', { ...body, email: email.toUpperCase() })).status,
    ).toBe(429);
    expect(
      (await request('/auth/login', 'POST', { ...body, tenantSlug: randomUUID() })).status,
    ).toBe(401);
    expect(
      (await request('/platform/auth/login', 'POST', { email, password: 'wrong-password' })).status,
    ).toBe(401);
    await prisma.loginThrottle.updateMany({ data: { expiresAt: new Date('2000-01-01') } });
    expect((await request('/auth/login', 'POST', body)).status).toBe(401);
    const rows = await prisma.loginThrottle.findMany();
    expect(rows.every((row) => !row.key.includes(email))).toBe(true);
  });

  it('limits platform login attempts and rotating accounts from one peer address', async () => {
    await prisma.loginThrottle.deleteMany();
    const email = `${randomUUID()}@example.test`;
    for (let index = 0; index < 10; index++) {
      expect(
        (await request('/platform/auth/login', 'POST', { email, password: 'wrong-password' }))
          .status,
      ).toBe(401);
    }
    expect(
      (await request('/platform/auth/login', 'POST', { email, password: 'wrong-password' })).status,
    ).toBe(429);
    for (let index = 0; index < 89; index++) {
      expect(
        (
          await request('/auth/login', 'POST', {
            email: `${randomUUID()}@example.test`,
            tenantSlug: 'unknown',
            password: 'wrong-password',
          })
        ).status,
      ).toBe(401);
    }
    expect(
      (
        await fetch(url + '/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.99' },
          body: JSON.stringify({
            email: `${randomUUID()}@example.test`,
            tenantSlug: 'unknown',
            password: 'wrong-password',
          }),
        })
      ).status,
    ).toBe(429);
  });

  it('permits valid credentials before the limit and does not reset counters on success', async () => {
    await prisma.loginThrottle.deleteMany();
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const user = await prisma.user.update({
      where: { id: owner.context.userId },
      data: {
        passwordHash: await passwords.hashPassword('valid-test-password'),
      },
    });
    const body = { email: user.email, tenantSlug: tenant.slug, password: 'valid-test-password' };
    expect((await request('/auth/login', 'POST', body)).status).toBe(201);
    for (let index = 0; index < 9; index++) {
      expect(
        (await request('/auth/login', 'POST', { ...body, password: 'wrong-password' })).status,
      ).toBe(401);
    }
    expect((await request('/auth/login', 'POST', body)).status).toBe(429);
  });
});
