import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { administrationFixture } from './administration-fixture';
import { IdentityService } from '../src/identity/identity.service';
import { MemberInvitationsService } from '../src/identity/member-invitations.service';
import { PasswordService } from '../src/auth/password.service';
import { EmailDispatchService } from '../src/email-dispatch/email-dispatch.service';
import { EmailDispatchWorkerService } from '../src/email-dispatch/email-dispatch-worker.service';
import { GmailDeliveryService } from '../src/access-requests/gmail-delivery.service';
import { DocumentRendersService } from '../src/document-renders/document-renders.service';
import { DocumentRenderWorkerService } from '../src/document-renders/document-render-worker.service';
import { WorkersService } from '../src/workers/workers.service';
import { StorageService } from '../src/storage/storage.service';
import { RetentionCleanupService } from '../src/operations/retention-cleanup.service';
import { TenantContext } from '../src/tenancy/tenancy.service';
import { FilesService } from '../src/files/files.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)(
  'Settings delivery and cleanup (isolated PostgreSQL)',
  () => {
    let prisma: PrismaClient;
    let db: PrismaService;
    let context: TenantContext;
    let identity: IdentityService;
    let invitations: MemberInvitationsService;
    const config = new ConfigService({
      PUBLIC_APP_URL: 'http://localhost:3000',
      ONBOARDING_EMAIL_PROVIDER: 'gmail',
      WORKSPACE_EMAIL_ENABLED: 'true',
    });
    const passwords = new PasswordService();
    beforeAll(() => {
      if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
        throw new Error('Use an isolated QA database.');
      prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
      db = prisma as PrismaService;
      invitations = new MemberInvitationsService(db, config, passwords);
      identity = new IdentityService(db, invitations);
    });
    beforeEach(async () => {
      const tenant = await prisma.tenant.create({
        data: {
          name: 'Delivery QA',
          slug: `delivery-${randomUUID()}`,
          baseCurrency: 'USD',
          countryCode: 'US',
        },
      });
      const fixture = await administrationFixture(prisma, tenant.id);
      context = {
        ...fixture.context,
        locationAccess: { allLocations: true, branchIds: [], warehouseIds: [] },
      };
    });
    afterAll(async () => {
      await prisma?.$disconnect();
    });
    async function token(email: string) {
      const mail = await prisma.onboardingEmail.findFirstOrThrow({
        where: { recipient: email },
        orderBy: { createdAt: 'desc' },
      });
      return /token=([a-f0-9]{64})/.exec(mail.body)![1];
    }
    it('queues an invitation atomically, accepts once and keeps tokens and password hashes out of member responses', async () => {
      const member = await identity.inviteMember(context, {
        email: `${randomUUID()}@example.test`,
        displayName: 'New employee',
      });
      expect(member).not.toHaveProperty('invitationHash');
      expect(member.user).not.toHaveProperty('passwordHash');
      const link = await token(member.user.email);
      expect(await invitations.inspect(link)).toMatchObject({ existingAccount: false });
      await expect(identity.activateMember(context, member.id)).rejects.toThrow(
        'accept their invitation',
      );
      await invitations.accept(link, 'a-new-employee-password');
      await expect(invitations.accept(link, 'another-password-value')).rejects.toThrow(
        'invitation',
      );
      const user = await prisma.user.findUniqueOrThrow({ where: { id: member.userId } });
      expect(await passwords.verifyPassword('a-new-employee-password', user.passwordHash!)).toBe(
        true,
      );
      expect(await prisma.membership.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject(
        { status: 'ACTIVE', invitationHash: null },
      );
    });
    it('requires an existing account password without replacing shared credentials', async () => {
      const passwordHash = await passwords.hashPassword('original-employee-password');
      const user = await prisma.user.create({
        data: {
          email: `${randomUUID()}@example.test`,
          displayName: 'Existing employee',
          passwordHash,
        },
      });
      const member = await identity.inviteMember(context, {
        email: user.email,
        displayName: 'Do not rename',
      });
      const link = await token(user.email);
      expect(await invitations.inspect(link)).toMatchObject({ existingAccount: true });
      await expect(invitations.accept(link, 'different-new-password')).rejects.toThrow(
        'existing Ordra password',
      );
      await invitations.accept(link, 'original-employee-password');
      expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
        passwordHash,
        displayName: 'Existing employee',
      });
      expect((await identity.listMembers(context)).find((m) => m.id === member.id)?.status).toBe(
        'ACTIVE',
      );
    });
    it('invalidates old links on resend and rejects expired, disabled and foreign membership invitations', async () => {
      const member = await identity.inviteMember(context, {
        email: `${randomUUID()}@example.test`,
        displayName: 'Invited employee',
      });
      const first = await token(member.user.email);
      await identity.resendInvitation(context, member.id);
      const second = await token(member.user.email);
      await expect(invitations.inspect(first)).rejects.toThrow('invitation');
      await expect(
        identity.resendInvitation({ ...context, tenantId: randomUUID() }, member.id),
      ).rejects.toThrow();
      await prisma.membership.update({
        where: { id: member.id },
        data: { invitationExpiresAt: new Date(0) },
      });
      await expect(invitations.accept(second, 'new-employee-password')).rejects.toThrow(
        'invitation',
      );
      await identity.resendInvitation(context, member.id);
      const third = await token(member.user.email);
      await identity.disableMember(context, member.id);
      await expect(invitations.accept(third, 'new-employee-password')).rejects.toThrow(
        'invitation',
      );
      await expect(identity.activateMember(context, member.id)).rejects.toThrow(
        'accept their invitation',
      );
      await identity.resendInvitation(context, member.id);
      await invitations.accept(await token(member.user.email), 'new-employee-password');
    });
    async function dispatch() {
      return new EmailDispatchService(db, config).requestEmailDispatch(context, {
        recipientEmail: `${randomUUID()}@example.test`,
        subject: 'Workspace update',
        bodyText: 'A real queued update.',
      });
    }
    it('delivers queued workspace email once, records its provider reference and does not resend sent mail', async () => {
      const item = await dispatch();
      const send = jest.fn().mockResolvedValue('gmail-qa-id');
      const worker = new EmailDispatchWorkerService(
        db,
        { send } as unknown as GmailDeliveryService,
        config,
      );
      for (let i = 0; i < 10; i++) {
        await worker.deliverPending();
        if (
          (await prisma.emailDispatch.findUniqueOrThrow({ where: { id: item.id } })).status !==
          'QUEUED'
        )
          break;
      }
      expect(
        await prisma.emailDispatch.findUniqueOrThrow({ where: { id: item.id } }),
      ).toMatchObject({ status: 'SENT', providerMessageId: 'gmail-qa-id', attemptCount: 1 });
      expect(
        await prisma.backgroundJob.findUniqueOrThrow({ where: { id: item.jobId } }),
      ).toMatchObject({ status: 'COMPLETED' });
      const calls = send.mock.calls.filter(
        (call: unknown[]) => call[0] === item.recipientEmail,
      ).length;
      await worker.deliverPending();
      expect(
        send.mock.calls.filter((call: unknown[]) => call[0] === item.recipientEmail),
      ).toHaveLength(calls);
    });
    it('backs off explicit Gmail rejections and does not automatically resend uncertain delivery', async () => {
      const item = await dispatch();
      const send = jest.fn().mockRejectedValue(new Error('Gmail delivery failed'));
      const worker = new EmailDispatchWorkerService(
        db,
        { send } as unknown as GmailDeliveryService,
        config,
      );
      for (let i = 0; i < 10; i++) {
        await worker.deliverPending();
        if ((await prisma.emailDispatch.findUniqueOrThrow({ where: { id: item.id } })).attemptCount)
          break;
      }
      const retried = await prisma.emailDispatch.findUniqueOrThrow({ where: { id: item.id } });
      expect(retried).toMatchObject({ status: 'QUEUED', attemptCount: 1 });
      expect(retried.availableAt.getTime()).toBeGreaterThan(Date.now());
      await prisma.emailDispatch.update({
        where: { id: item.id },
        data: { availableAt: new Date(0) },
      });
      send.mockRejectedValue(new Error('Request timed out'));
      await worker.deliverPending();
      expect(
        await prisma.emailDispatch.findUniqueOrThrow({ where: { id: item.id } }),
      ).toMatchObject({ status: 'FAILED', attemptCount: 2 });
    });
    async function purchaseOrder() {
      const tenantId = context.tenantId;
      const branch = await prisma.branch.create({
        data: { tenantId, code: 'QA', name: 'QA branch' },
      });
      const warehouse = await prisma.warehouse.create({
        data: { tenantId, branchId: branch.id, code: 'QA', name: 'QA warehouse' },
      });
      const supplier = await prisma.partner.create({
        data: { tenantId, name: 'QA supplier', partnerType: 'SUPPLIER' },
      });
      const unit = await prisma.unitOfMeasure.create({
        data: { tenantId, code: 'EA', name: 'Each' },
      });
      const product = await prisma.product.create({
        data: { tenantId, sku: 'QA', name: 'Office paper', baseUnitId: unit.id },
      });
      return prisma.purchaseOrder.create({
        data: {
          tenantId,
          reference: 'PO-QA-0001',
          supplierId: supplier.id,
          branchId: branch.id,
          warehouseId: warehouse.id,
          subtotalMinor: 24000,
          grandTotalMinor: 24000,
          lines: {
            create: {
              tenantId,
              productId: product.id,
              descriptionSnapshot: 'Office paper',
              orderedQty: 2,
              unitId: unit.id,
              baseQty: 2,
              unitCostMinor: 12000,
              lineSubtotalMinor: 24000,
              lineTotalMinor: 24000,
            },
          },
        },
      });
    }
    it('generates and persists a real PDF, reuses completed output and rejects foreign source records', async () => {
      const order = await purchaseOrder();
      const renders = new DocumentRendersService(db);
      const render = await renders.requestDocumentRender(context, {
        entityType: 'PURCHASE_ORDER',
        entityId: order.id,
      });
      const bytes: Buffer[] = [];
      const storage = {
        assertPersistentStorageConfigured: jest.fn(),
        putObject: jest.fn((input: { body: Buffer }) => {
          bytes.push(input.body);
          return Promise.resolve({ persisted: true, provider: 's3_compatible' });
        }),
      };
      const worker = new DocumentRenderWorkerService(
        db,
        storage as unknown as StorageService,
        new WorkersService(db),
      );
      const job = await prisma.backgroundJob.findUniqueOrThrow({ where: { id: render.jobId } });
      const result = await worker.process(job);
      expect(result.persisted).toBe(true);
      expect(bytes[0].subarray(0, 5).toString()).toBe('%PDF-');
      expect(bytes[0].toString().trimEnd().endsWith('%%EOF')).toBe(true);
      const completed = await prisma.documentRender.findUniqueOrThrow({
        where: { id: render.id },
        include: { file: true },
      });
      expect(completed).toMatchObject({
        status: 'RENDERED',
        file: { mimeType: 'application/pdf', tenantId: context.tenantId },
      });
      expect(completed.file!.sizeBytes).toBe(bytes[0].length);
      await worker.process(job);
      expect(storage.putObject).toHaveBeenCalledTimes(1);
      await expect(
        renders.requestDocumentRender(context, {
          entityType: 'PURCHASE_ORDER',
          entityId: randomUUID(),
        }),
      ).rejects.toThrow('not found');
      expect(
        await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } }),
      ).toMatchObject({ grandTotalMinor: 24000, status: 'DRAFT' });
    });
    it('fails document jobs visibly when storage is unavailable instead of claiming a generated file', async () => {
      const order = await purchaseOrder();
      const render = await new DocumentRendersService(db).requestDocumentRender(context, {
        entityType: 'PURCHASE_ORDER',
        entityId: order.id,
      });
      const worker = new DocumentRenderWorkerService(
        db,
        {
          assertPersistentStorageConfigured: () => {
            throw new Error('storage unavailable');
          },
        } as unknown as StorageService,
        new WorkersService(db),
      );
      await expect(
        worker.process(
          await prisma.backgroundJob.findUniqueOrThrow({ where: { id: render.jobId } }),
        ),
      ).rejects.toThrow('storage unavailable');
      expect(
        await prisma.documentRender.findUniqueOrThrow({ where: { id: render.id } }),
      ).toMatchObject({ status: 'FAILED', fileId: null });
    });
    it('cleans only expired tenant data, preserves running jobs and respects legal holds and disabled policies', async () => {
      const old = new Date(Date.now() - 400 * 86400000);
      const oldEvent = await prisma.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          action: 'QA_OLD_EVENT',
          entityType: 'QA',
          createdAt: old,
        },
      });
      const recent = await prisma.auditEvent.create({
        data: { tenantId: context.tenantId, action: 'QA_RECENT_EVENT', entityType: 'QA' },
      });
      const running = await prisma.backgroundJob.create({
        data: { tenantId: context.tenantId, jobType: 'EXPORT', status: 'RUNNING', createdAt: old },
      });
      const terminal = await prisma.backgroundJob.create({
        data: {
          tenantId: context.tenantId,
          jobType: 'EXPORT',
          status: 'COMPLETED',
          createdAt: old,
          finishedAt: old,
        },
      });
      const policy = await prisma.tenantRetentionPolicy.create({
        data: {
          tenantId: context.tenantId,
          subject: 'AUDIT_EVENTS',
          retainForDays: 365,
          legalHold: true,
        },
      });
      await prisma.tenantRetentionPolicy.create({
        data: { tenantId: context.tenantId, subject: 'BACKGROUND_JOBS', retainForDays: 30 },
      });
      const worker = new RetentionCleanupService(db, {} as StorageService, config);
      expect(await worker.cleanupTenant(context.tenantId)).toEqual({ deleted: 0, held: true });
      await prisma.tenantRetentionPolicy.update({
        where: { id: policy.id },
        data: { legalHold: false, isEnabled: false },
      });
      expect((await worker.cleanupTenant(context.tenantId)).deleted).toBe(1);
      expect(await prisma.auditEvent.findUnique({ where: { id: oldEvent.id } })).not.toBeNull();
      await prisma.tenantRetentionPolicy.update({
        where: { id: policy.id },
        data: { isEnabled: true },
      });
      expect((await worker.cleanupTenant(context.tenantId)).deleted).toBe(1);
      expect(await prisma.auditEvent.findUnique({ where: { id: oldEvent.id } })).toBeNull();
      expect(await prisma.auditEvent.findUnique({ where: { id: recent.id } })).not.toBeNull();
      expect(await prisma.backgroundJob.findUnique({ where: { id: running.id } })).not.toBeNull();
      expect(await prisma.backgroundJob.findUnique({ where: { id: terminal.id } })).toBeNull();
      expect((await worker.cleanupTenant(context.tenantId)).deleted).toBe(0);
    });
    it('allows only one concurrent invitation acceptance', async () => {
      const member = await identity.inviteMember(context, {
        email: `${randomUUID()}@example.test`,
        displayName: 'Concurrent employee',
      });
      const invitation = await token(member.user.email);
      const results = await Promise.allSettled([
        invitations.accept(invitation, 'first-new-password-123'),
        invitations.accept(invitation, 'second-new-password-123'),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(
        await prisma.auditEvent.count({
          where: {
            tenantId: context.tenantId,
            entityId: member.id,
            action: 'MEMBER_INVITATION_ACCEPTED',
          },
        }),
      ).toBe(1);
    });
    it('claims a queued email once across worker instances and blocks delivery when permission is revoked', async () => {
      const item = await dispatch();
      const send = jest.fn().mockResolvedValue('claimed-once');
      const worker = () =>
        new EmailDispatchWorkerService(db, { send } as unknown as GmailDeliveryService, config);
      for (let i = 0; i < 10; i++) {
        await Promise.all([worker().deliverPending(), worker().deliverPending()]);
        if (
          (await prisma.emailDispatch.findUniqueOrThrow({ where: { id: item.id } })).status !==
          'QUEUED'
        )
          break;
      }
      expect(
        send.mock.calls.filter((call: unknown[]) => call[0] === item.recipientEmail),
      ).toHaveLength(1);
      const blocked = await dispatch();
      await prisma.membershipRole.deleteMany({ where: { membershipId: context.membershipId } });
      for (let i = 0; i < 10; i++) {
        await worker().deliverPending();
        if (
          (await prisma.emailDispatch.findUniqueOrThrow({ where: { id: blocked.id } })).status !==
          'QUEUED'
        )
          break;
      }
      expect(
        send.mock.calls.filter((call: unknown[]) => call[0] === blocked.recipientEmail),
      ).toHaveLength(0);
      expect(
        await prisma.emailDispatch.findUniqueOrThrow({ where: { id: blocked.id } }),
      ).toMatchObject({ status: 'FAILED' });
    });
    it('keeps file cleanup tenant-scoped and preserves linked files and foreign audit history', async () => {
      const tenantId = context.tenantId;
      const old = new Date(Date.now() - 400 * 86400000);
      const other = await prisma.tenant.create({
        data: { name: 'Other retained tenant', slug: randomUUID() },
      });
      const foreign = await prisma.auditEvent.create({
        data: { tenantId: other.id, action: 'FOREIGN_HISTORY', entityType: 'QA', createdAt: old },
      });
      const unlinked = await prisma.storedFile.create({
        data: {
          tenantId,
          storageKey: `tenants/${tenantId}/exports/old.json`,
          fileName: 'old.json',
          mimeType: 'application/json',
          sizeBytes: 12,
          createdAt: old,
        },
      });
      const linked = await prisma.storedFile.create({
        data: {
          tenantId,
          storageKey: `tenants/${tenantId}/exports/linked.json`,
          fileName: 'linked.json',
          mimeType: 'application/json',
          sizeBytes: 12,
          createdAt: old,
        },
      });
      const job = await prisma.backgroundJob.create({
        data: { tenantId, jobType: 'EXPORT', status: 'COMPLETED' },
      });
      await prisma.exportJob.create({
        data: {
          tenantId,
          jobId: job.id,
          exportType: 'TENANT_EXPORT',
          subject: 'Records',
          status: 'COMPLETED',
          fileId: linked.id,
        },
      });
      for (const subject of ['STORED_FILES', 'AUDIT_EVENTS'] as const)
        await prisma.tenantRetentionPolicy.create({
          data: { tenantId, subject, retainForDays: 365 },
        });
      const deleteObject = jest.fn().mockResolvedValue(undefined);
      const worker = new RetentionCleanupService(
        db,
        { deleteObject } as unknown as StorageService,
        config,
      );
      expect((await worker.cleanupTenant(tenantId)).deleted).toBe(1);
      expect(deleteObject).toHaveBeenCalledWith(unlinked.storageKey);
      expect(await prisma.storedFile.findUnique({ where: { id: unlinked.id } })).toBeNull();
      expect(await prisma.storedFile.findUnique({ where: { id: linked.id } })).not.toBeNull();
      expect(await prisma.auditEvent.findUnique({ where: { id: foreign.id } })).not.toBeNull();
    });
    it('rechecks document permissions before producing an artifact', async () => {
      const order = await purchaseOrder();
      const render = await new DocumentRendersService(db).requestDocumentRender(context, {
        entityType: 'PURCHASE_ORDER',
        entityId: order.id,
      });
      await prisma.membershipRole.deleteMany({ where: { membershipId: context.membershipId } });
      const putObject = jest.fn();
      const worker = new DocumentRenderWorkerService(
        db,
        { putObject } as unknown as StorageService,
        new WorkersService(db),
      );
      await expect(
        worker.process(
          await prisma.backgroundJob.findUniqueOrThrow({ where: { id: render.jobId } }),
        ),
      ).rejects.toThrow('permissions');
      expect(putObject).not.toHaveBeenCalled();
      expect(
        await prisma.documentRender.findUniqueOrThrow({ where: { id: render.id } }),
      ).toMatchObject({ status: 'FAILED', fileId: null });
    });
    it('renders invoices, credit notes, goods receipts and dispatches and authorizes their downloads', async () => {
      const tenantId = context.tenantId;
      const order = await purchaseOrder();
      const line = await prisma.purchaseOrderLine.findFirstOrThrow({
        where: { purchaseOrderId: order.id },
      });
      await prisma.partner.update({
        where: { id: order.supplierId },
        data: { partnerType: 'BOTH' },
      });
      const sale = await prisma.salesOrder.create({
        data: {
          tenantId,
          reference: 'SO-QA',
          customerId: order.supplierId,
          branchId: order.branchId,
          warehouseId: order.warehouseId,
          lines: {
            create: {
              tenantId,
              productId: line.productId,
              descriptionSnapshot: 'Office paper',
              orderedQty: 2,
              unitId: line.unitId,
              baseQty: 2,
              unitPriceMinor: 12000,
              lineSubtotalMinor: 24000,
              lineTotalMinor: 24000,
            },
          },
        },
        include: { lines: true },
      });
      const dispatch = await prisma.dispatch.create({
        data: {
          tenantId,
          reference: 'DN-QA',
          salesOrderId: sale.id,
          warehouseId: order.warehouseId,
          lines: {
            create: {
              tenantId,
              salesOrderLineId: sale.lines[0].id,
              productId: line.productId,
              quantity: 2,
            },
          },
        },
        include: { lines: true },
      });
      const invoice = await prisma.invoice.create({
        data: {
          tenantId,
          reference: 'INV-QA',
          customerId: order.supplierId,
          salesOrderId: sale.id,
          dispatchId: dispatch.id,
          dueDate: new Date(),
          subtotalMinor: 24000,
          grandTotalMinor: 24000,
          lines: {
            create: {
              tenantId,
              salesOrderLineId: sale.lines[0].id,
              dispatchLineId: dispatch.lines[0].id,
              productId: line.productId,
              descriptionSnapshot: 'Office paper',
              quantity: 2,
              unitPriceMinor: 12000,
              lineSubtotalMinor: 24000,
              lineTotalMinor: 24000,
            },
          },
        },
        include: { lines: true },
      });
      const returned = await prisma.return.create({
        data: {
          tenantId,
          reference: 'RET-QA',
          returnType: 'CUSTOMER_RETURN',
          partnerId: order.supplierId,
          sourceType: 'INVOICE',
          sourceId: invoice.id,
          lines: {
            create: {
              tenantId,
              productId: line.productId,
              requestedQty: 1,
              sourceLineType: 'InvoiceLine',
              sourceLineId: invoice.lines[0].id,
            },
          },
        },
        include: { lines: true },
      });
      const credit = await prisma.creditNote.create({
        data: {
          tenantId,
          reference: 'CN-QA',
          customerId: order.supplierId,
          invoiceId: invoice.id,
          returnId: returned.id,
          subtotalMinor: 12000,
          grandTotalMinor: 12000,
          lines: {
            create: {
              tenantId,
              invoiceLineId: invoice.lines[0].id,
              returnLineId: returned.lines[0].id,
              productId: line.productId,
              descriptionSnapshot: 'Office paper returned',
              quantity: 1,
              unitPriceMinor: 12000,
              lineSubtotalMinor: 12000,
              lineTotalMinor: 12000,
            },
          },
        },
      });
      const receipt = await prisma.purchaseReceipt.create({
        data: {
          tenantId,
          reference: 'GR-QA',
          purchaseOrderId: order.id,
          warehouseId: order.warehouseId,
          lines: {
            create: {
              tenantId,
              purchaseOrderLineId: line.id,
              productId: line.productId,
              quantity: 2,
            },
          },
        },
      });
      const putObject = jest.fn().mockResolvedValue({ persisted: true, provider: 's3_compatible' });
      const createDownloadUrl = jest.fn().mockResolvedValue({
        downloadUrl: 'https://files.example.test/document.pdf',
        provider: 's3_compatible',
      });
      const storage = {
        assertPersistentStorageConfigured: jest.fn(),
        putObject,
        createDownloadUrl,
      } as unknown as StorageService;
      const worker = new DocumentRenderWorkerService(db, storage, new WorkersService(db));
      for (const [entityType, entityId] of [
        ['INVOICE', invoice.id],
        ['CREDIT_NOTE', credit.id],
        ['PURCHASE_RECEIPT', receipt.id],
        ['DISPATCH', dispatch.id],
      ] as const) {
        const render = await new DocumentRendersService(db).requestDocumentRender(context, {
          entityType,
          entityId,
        });
        const result = await worker.process(
          await prisma.backgroundJob.findUniqueOrThrow({ where: { id: render.jobId } }),
        );
        expect(
          await new FilesService(db, storage).createDownloadUrl(context, result.fileId as string),
        ).toMatchObject({
          mimeType: 'application/pdf',
          downloadUrl: 'https://files.example.test/document.pdf',
        });
        await expect(
          new FilesService(db, storage).createDownloadUrl(
            { ...context, tenantId: randomUUID() },
            result.fileId as string,
          ),
        ).rejects.toThrow('not found');
      }
      expect(putObject).toHaveBeenCalledTimes(4);
    });
    it('refuses to claim email delivery is queued when the provider is disabled', async () => {
      const disabled = new ConfigService({
        PUBLIC_APP_URL: 'http://localhost:3000',
        ONBOARDING_EMAIL_PROVIDER: 'disabled',
        WORKSPACE_EMAIL_ENABLED: 'false',
      });
      await expect(
        new EmailDispatchService(db, disabled).requestEmailDispatch(context, {
          recipientEmail: 'recipient@example.test',
          subject: 'Test',
          bodyText: 'Test',
        }),
      ).rejects.toThrow('not connected');
      await expect(
        new IdentityService(db, new MemberInvitationsService(db, disabled, passwords)).inviteMember(
          context,
          { email: `${randomUUID()}@example.test`, displayName: 'Not created' },
        ),
      ).rejects.toThrow('not connected');
      expect(await prisma.emailDispatch.count({ where: { tenantId: context.tenantId } })).toBe(0);
      expect(
        await prisma.membership.count({ where: { tenantId: context.tenantId, status: 'INVITED' } }),
      ).toBe(0);
    });
    it('does not send or modify a background job linked from a different tenant', async () => {
      const other = await prisma.tenant.create({
        data: { name: 'Foreign job owner', slug: randomUUID() },
      });
      const job = await prisma.backgroundJob.create({
        data: { tenantId: other.id, jobType: 'EMAIL' },
      });
      const dispatch = await prisma.emailDispatch.create({
        data: {
          tenantId: context.tenantId,
          jobId: job.id,
          recipientEmail: `${randomUUID()}@example.test`,
          subject: 'Invalid linked job',
          bodyText: 'Not deliverable',
          requestedByUserId: context.userId,
        },
      });
      const send = jest.fn().mockResolvedValue('should-not-send');
      const worker = new EmailDispatchWorkerService(
        db,
        { send } as unknown as GmailDeliveryService,
        config,
      );
      for (let i = 0; i < 10; i++) {
        await worker.deliverPending();
        if (
          (await prisma.emailDispatch.findUniqueOrThrow({ where: { id: dispatch.id } })).status !==
          'QUEUED'
        )
          break;
      }
      expect(
        send.mock.calls.filter((call: unknown[]) => call[0] === dispatch.recipientEmail),
      ).toHaveLength(0);
      expect(await prisma.backgroundJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject(
        { tenantId: other.id, status: 'QUEUED' },
      );
      expect(
        await prisma.emailDispatch.findUniqueOrThrow({ where: { id: dispatch.id } }),
      ).toMatchObject({ status: 'FAILED' });
    });
    it('does not overwrite a retry scheduled after another worker read the queue', async () => {
      const item = await dispatch();
      const job = await prisma.backgroundJob.findUniqueOrThrow({ where: { id: item.jobId } });
      const nextAttempt = new Date(Date.now() + 60000);
      await prisma.emailDispatch.update({
        where: { id: item.id },
        data: { attemptCount: 1, availableAt: nextAttempt },
      });
      // The row and its included job can be read in separate statements across another worker's retry.
      const snapshot = jest
        .spyOn(prisma.emailDispatch, 'findMany')
        .mockResolvedValueOnce([{ ...item, job: { ...job, status: 'RUNNING' } }] as never);
      const send = jest.fn();
      try {
        await new EmailDispatchWorkerService(
          db,
          { send } as unknown as GmailDeliveryService,
          config,
        ).deliverPending();
        expect(snapshot.mock.calls[0]?.[0]?.where?.status).toBe('QUEUED');
        expect(
          await prisma.emailDispatch.findUniqueOrThrow({ where: { id: item.id } }),
        ).toMatchObject({ status: 'QUEUED', attemptCount: 1, availableAt: nextAttempt });
        expect(send).not.toHaveBeenCalled();
      } finally {
        snapshot.mockRestore();
      }
    });
  },
);
