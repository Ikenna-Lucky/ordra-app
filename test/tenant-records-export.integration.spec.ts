import { MembershipStatus, PartnerType, PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { createServer } from 'http';
import { AddressInfo } from 'net';
import { ExportWorkerService } from '../src/exports/export-worker.service';
import { ExportsService } from '../src/exports/exports.service';
import { TenantRecordsExportService } from '../src/exports/tenant-records-export.service';
import { FilesService } from '../src/files/files.service';
import { OperationsService } from '../src/operations/operations.service';
import { StorageService } from '../src/storage/storage.service';
import { WorkersService } from '../src/workers/workers.service';

const testDatabaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = testDatabaseUrl ? describe : describe.skip;

run('Tenant business-record export (PostgreSQL)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    const databaseName = new URL(testDatabaseUrl!).pathname.split('/').pop();
    if (!databaseName || !/(?:^|_)(?:test|qa)$/.test(databaseName)) {
      throw new Error('Use a disposable database whose name ends in _test or _qa.');
    }
    prisma = new PrismaClient({ datasources: { db: { url: testDatabaseUrl! } } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('exports every page for one tenant without leaking another tenant’s records', async () => {
    const tenant = await prisma.tenant.create({
      data: {
        name: 'Export QA',
        slug: `export-qa-${Date.now()}`,
        countryCode: 'GB',
        baseCurrency: 'GBP',
      },
    });
    const other = await prisma.tenant.create({
      data: {
        name: 'Other QA',
        slug: `other-qa-${Date.now()}`,
        countryCode: 'US',
        baseCurrency: 'USD',
      },
    });
    await prisma.partner.createMany({
      data: Array.from({ length: 501 }, (_, index) => ({
        tenantId: tenant.id,
        partnerType: PartnerType.CUSTOMER,
        name: `Customer ${index}`,
        code: `QA-${index}`,
        countryCode: 'GB',
        currencyCode: 'GBP',
      })),
    });
    const foreign = await prisma.partner.create({
      data: {
        tenantId: other.id,
        partnerType: PartnerType.CUSTOMER,
        name: 'Foreign customer',
        code: 'FOREIGN',
        countryCode: 'US',
        currencyCode: 'USD',
      },
    });

    const artifact = await new TenantRecordsExportService(prisma as never).create(
      tenant.id,
      'postgres-qa',
      new Date('2026-10-21T00:00:00.000Z'),
    );
    try {
      const raw = await readFile(artifact.path, 'utf8');
      const body = JSON.parse(raw) as {
        kind: string;
        tenant: { id: string; baseCurrency: string };
        tables: { partner: Array<{ id: string; tenantId: string }> };
        counts: { partner: number };
      };
      expect(body.kind).toBe('TENANT_BUSINESS_RECORDS');
      expect(body.tenant).toMatchObject({ id: tenant.id, baseCurrency: 'GBP' });
      expect(body.tables.partner).toHaveLength(501);
      expect(body.counts.partner).toBe(501);
      expect(body.tables.partner.every((row) => row.tenantId === tenant.id)).toBe(true);
      expect(body.tables.partner.some((row) => row.id === foreign.id)).toBe(false);
      expect(artifact.sizeBytes).toBe(Buffer.byteLength(raw, 'utf8'));
      expect(artifact.checksum).toBe(createHash('sha256').update(raw).digest('hex'));
    } finally {
      await artifact.dispose();
    }
  });

  it('marks an interrupted export as failed and leaves the others alone', async () => {
    const { id: tenantId } = await prisma.tenant.create({
      data: { name: 'Interrupted QA', slug: `interrupted-qa-${Date.now()}` },
    });
    const start = async (
      minutesAgo: number,
      status: 'QUEUED' | 'RUNNING' | 'COMPLETED',
      jobStatus: 'RUNNING' | 'COMPLETED' = 'RUNNING',
    ) => {
      const job = await prisma.backgroundJob.create({
        data: {
          tenantId,
          jobType: 'EXPORT',
          status: jobStatus,
          startedAt: new Date(Date.now() - minutesAgo * 60_000),
        },
      });
      const { id } = await prisma.exportJob.create({
        data: { tenantId, exportType: 'TENANT_EXPORT', subject: 'QA', status, jobId: job.id },
      });
      return id;
    };
    const stopped = await start(16, 'RUNNING');
    const stoppedEarly = await start(16, 'QUEUED');
    const working = await start(14, 'RUNNING');
    const finished = await start(16, 'COMPLETED', 'COMPLETED');

    const db = prisma as never;
    const worker = new ExportWorkerService(db, {} as never, {} as never, {} as never);
    await worker.failInterruptedExports();
    await worker.failInterruptedExports();

    const read = async (id: string) => {
      const saved = await prisma.exportJob.findUniqueOrThrow({
        where: { id },
        include: { job: true },
      });
      return [saved.status, saved.job.status, saved.job.errorMessage];
    };
    const interrupted = 'This export was interrupted. Please request it again.';
    expect(await read(stopped)).toEqual(['FAILED', 'FAILED', interrupted]);
    expect(await read(stoppedEarly)).toEqual(['FAILED', 'FAILED', interrupted]);
    expect(await read(working)).toEqual(['RUNNING', 'RUNNING', null]);
    expect(await read(finished)).toEqual(['COMPLETED', 'COMPLETED', null]);
    expect(
      await prisma.auditEvent.count({ where: { tenantId, action: 'EXPORT_JOB_FAILED' } }),
    ).toBe(2);
  });

  it('persists a queued export and restricts its download to an authorized tenant member', async () => {
    const objects = new Map<string, Buffer>();
    const server = createServer((request, response) => {
      void (async () => {
        const key = new URL(request.url ?? '/', 'http://localhost').pathname;
        if (request.method === 'PUT') {
          const chunks: Buffer[] = [];
          for await (const chunk of request as AsyncIterable<Buffer>) chunks.push(chunk);
          const raw = Buffer.concat(chunks);
          objects.set(
            key,
            request.headers['content-encoding']?.includes('aws-chunked')
              ? decodeAwsChunks(raw)
              : raw,
          );
          response.writeHead(200, { ETag: '"qa"' }).end();
          return;
        }
        const body = objects.get(key);
        if (!body) {
          response.writeHead(404).end();
          return;
        }
        response.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Length': body.length,
        });
        response.end(request.method === 'HEAD' ? undefined : body);
      })().catch(() => response.writeHead(500).end());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const tenant = await prisma.tenant.create({
        data: {
          name: 'Worker QA',
          slug: `worker-qa-${Date.now()}`,
          countryCode: 'GB',
          baseCurrency: 'GBP',
        },
      });
      const other = await prisma.tenant.create({
        data: { name: 'Other worker QA', slug: `other-worker-qa-${Date.now()}` },
      });
      const user = await prisma.user.create({
        data: { email: `export-qa-${Date.now()}@example.test`, displayName: 'Export QA' },
      });
      const membership = await prisma.membership.create({
        data: { tenantId: tenant.id, userId: user.id, status: MembershipStatus.ACTIVE },
      });
      const role = await prisma.role.create({ data: { tenantId: tenant.id, name: 'Export QA' } });
      const permission = await prisma.permission.upsert({
        where: { key: 'operations.data_export.manage' },
        create: { key: 'operations.data_export.manage' },
        update: {},
      });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: permission.id },
      });
      const locationPermission = await prisma.permission.upsert({
        where: { key: 'locations.all' },
        create: { key: 'locations.all' },
        update: {},
      });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: locationPermission.id },
      });
      const filePermission = await prisma.permission.upsert({
        where: { key: 'files.read' },
        create: { key: 'files.read' },
        update: {},
      });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: filePermission.id },
      });
      await prisma.membershipRole.create({
        data: { membershipId: membership.id, roleId: role.id },
      });
      await prisma.partner.create({
        data: {
          tenantId: tenant.id,
          partnerType: PartnerType.SUPPLIER,
          name: 'Supplier QA',
          code: 'SUP-QA',
        },
      });

      const context = { tenantId: tenant.id, userId: user.id, membershipId: membership.id };
      const operations = new OperationsService(prisma as never, {} as never);
      const queued = await operations.requestTenantExport(context, { reason: 'Integration QA' });
      const address = server.address() as AddressInfo;
      const configValues: Record<string, string> = {
        STORAGE_PROVIDER: 's3_compatible',
        STORAGE_S3_ENDPOINT: `http://127.0.0.1:${address.port}`,
        STORAGE_S3_REGION: 'us-east-1',
        STORAGE_S3_BUCKET: 'ordra-qa',
        STORAGE_ACCESS_KEY_ID: 'qa-key',
        STORAGE_SECRET_ACCESS_KEY: 'qa-secret',
      };
      const config = {
        get: (key: string) => configValues[key],
        getOrThrow: (key: string) => configValues[key],
      } as ConfigService;
      const storage = new StorageService(config);
      const workers = new WorkersService(prisma as never);
      const exportWorker = new ExportWorkerService(
        prisma as never,
        workers,
        storage,
        new TenantRecordsExportService(prisma as never),
      );
      exportWorker.onModuleInit();
      // Process this fixture's job; other test tenants may have older jobs in the shared queue.
      const backgroundJob = await prisma.backgroundJob.update({
        where: { id: queued.jobId },
        data: { status: 'RUNNING' },
      });
      const result = await exportWorker.processExportJob(backgroundJob);
      expect(result.exportJobId).toBe(queued.id);
      await prisma.backgroundJob.update({
        where: { id: queued.jobId },
        data: { status: 'COMPLETED', resultJson: result },
      });

      const exportsService = new ExportsService(prisma as never);
      const completed = await exportsService.getExportJob(context, queued.id);
      expect(completed.status).toBe('COMPLETED');
      expect(completed.file).not.toBeNull();
      await expect(
        exportsService.getExportJob({ tenantId: other.id }, queued.id),
      ).rejects.toThrow();

      const files = new FilesService(prisma as never, storage);
      const fileId = completed.file!.id;
      await expect(files.createDownloadUrl({ tenantId: other.id }, fileId)).rejects.toThrow();
      await expect(files.createDownloadUrl({ tenantId: tenant.id }, fileId)).rejects.toThrow();
      const link = await files.createDownloadUrl(context, fileId);
      const download = await fetch(link.downloadUrl);
      expect(download.ok).toBe(true);
      const body = (await download.json()) as { tables: { partner: Array<{ name: string }> } };
      expect(body.tables.partner.map((partner) => partner.name)).toContain('Supplier QA');
      expect(
        await prisma.auditEvent.count({
          where: { tenantId: tenant.id, action: 'STORED_FILE_DOWNLOAD_URL_REQUESTED' },
        }),
      ).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});

function decodeAwsChunks(raw: Buffer) {
  const chunks: Buffer[] = [];
  let offset = 0;
  while (offset < raw.length) {
    const end = raw.indexOf('\r\n', offset);
    if (end < 0) throw new Error('Malformed S3 test chunk header.');
    const length = Number.parseInt(raw.subarray(offset, end).toString('ascii').split(';')[0], 16);
    if (!Number.isFinite(length)) throw new Error('Malformed S3 test chunk length.');
    if (length === 0) break;
    chunks.push(raw.subarray(end + 2, end + 2 + length));
    offset = end + 2 + length + 2;
  }
  return Buffer.concat(chunks);
}
