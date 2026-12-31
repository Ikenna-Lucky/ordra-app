import {
  PrismaClient,
  AccountType,
  TaxType,
  DocumentRenderEntityType,
  NotificationType,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/audit/audit.service';
import { TenantsService } from '../src/tenants/tenants.service';
import { PasswordService } from '../src/auth/password.service';
import { MasterDataService } from '../src/master-data/master-data.service';
import { FinanceService } from '../src/finance/finance.service';
import { DocumentRendersService } from '../src/document-renders/document-renders.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { administrationFixture } from './administration-fixture';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TenantContext } from '../src/tenancy/tenancy.service';
import { OperationsService } from '../src/operations/operations.service';
import { EmailDispatchService } from '../src/email-dispatch/email-dispatch.service';
import { PlatformCheckoutGatewayService } from '../src/payment-gateways/platform-checkout-gateway.service';
import { TenantRetentionSubject } from '@prisma/client';
import { ConfigService } from '@nestjs/config';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)(
  'Settings workflows using an isolated PostgreSQL database',
  () => {
    let prisma: PrismaClient;
    let tenants: TenantsService;
    let master: MasterDataService;
    let finance: FinanceService;
    let documents: DocumentRendersService;
    let notifications: NotificationsService;
    let audit: AuditService;
    let context: TenantContext;
    let otherContext: typeof context;
    beforeAll(async () => {
      if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
        throw new Error('Use a disposable QA database');
      prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
      const db = prisma as unknown as PrismaService;
      audit = new AuditService(db);
      tenants = new TenantsService(db, audit, new PasswordService());
      master = new MasterDataService(db, audit);
      finance = new FinanceService(db);
      documents = new DocumentRendersService(db);
      notifications = new NotificationsService(db);
      for (const other of [false, true]) {
        const tenant = await prisma.tenant.create({
          data: {
            name: 'Settings verification',
            slug: `settings-qa-${randomUUID()}`,
            baseCurrency: 'USD',
            countryCode: 'US',
          },
        });
        const fixture = await administrationFixture(prisma, tenant.id);
        const scoped = {
          ...fixture.context,
          locationAccess: { allLocations: true, branchIds: [], warehouseIds: [] },
        };
        if (other) otherContext = scoped;
        else context = scoped;
      }
    });
    afterAll(async () => {
      await prisma?.$disconnect();
    });
    it('persists branches and warehouses, updates names and prevents cross-tenant access', async () => {
      const branch = await tenants.createBranch(context, { code: 'QA', name: 'QA branch' });
      const warehouse = await tenants.createWarehouse(context, {
        code: 'QA-WH',
        name: 'QA warehouse',
        branchId: branch.id,
      });
      await tenants.updateBranch(context, branch.id, { name: 'Updated branch' });
      await tenants.updateWarehouse(context, warehouse.id, { name: 'Updated warehouse' });
      const structure = await tenants.getStructure(context);
      expect(structure.branches).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: branch.id, name: 'Updated branch' }),
        ]),
      );
      expect(structure.warehouses).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: warehouse.id, name: 'Updated warehouse' }),
        ]),
      );
      await expect(
        tenants.updateBranch(otherContext, branch.id, { name: 'Forbidden' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        tenants.createWarehouse(otherContext, {
          code: 'OTHER',
          name: 'Forbidden',
          branchId: branch.id,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(tenants.deactivateBranch(context, branch.id)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await tenants.deactivateWarehouse(context, warehouse.id);
      await expect(tenants.deactivateBranch(context, branch.id)).resolves.toMatchObject({
        isActive: false,
      });
    });
    it('persists numbering changes and rejects backwards numbering', async () => {
      const updated = await tenants.updateDocumentSequence(context, 'INVOICE', {
        prefix: 'QA-',
        padding: 4,
        nextValue: 50,
      });
      expect(updated.nextReference).toBe('QA-0050');
      expect(await tenants.listDocumentSequences(context)).toEqual(
        expect.arrayContaining([expect.objectContaining({ nextReference: 'QA-0050' })]),
      );
      await expect(
        tenants.updateDocumentSequence(context, 'INVOICE', { nextValue: 49 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
    it('saves account mappings, validates account type and isolates finance setup', async () => {
      const asset = await master.createChartAccount(context, {
        code: 'QA1000',
        name: 'QA cash',
        accountType: AccountType.ASSET,
      });
      const income = await master.createChartAccount(context, {
        code: 'QA4000',
        name: 'QA revenue',
        accountType: AccountType.INCOME,
      });
      await expect(
        finance.setPostingAccount(context, 'CASH_BANK', { accountId: asset.id }),
      ).resolves.toBeDefined();
      await expect(
        finance.setPostingAccount(context, 'CASH_BANK', { accountId: income.id }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        finance.setPostingAccount(otherContext, 'CASH_BANK', { accountId: asset.id }),
      ).rejects.toBeInstanceOf(BadRequestException);
      const bank = await master.createBankAccount(context, {
        name: 'QA bank',
        currencyCode: 'USD',
        ledgerAccountId: asset.id,
      });
      expect(await master.listBankAccounts(context)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: bank.id })]),
      );
      await expect(
        master.createBankAccount(context, { name: 'Invalid currency', currencyCode: 'NGN' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      const tax = await master.createTaxCode(context, {
        code: 'QA-TAX',
        name: 'QA sales tax',
        taxType: TaxType.VAT,
        ratePercent: 7.5,
        effectiveFrom: '2026-01-01',
      });
      expect(await master.listTaxCodes(context)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: tax.id, ratePercent: tax.ratePercent }),
        ]),
      );
      await expect(
        master.createTaxCode(context, {
          code: 'INVALID',
          name: 'Invalid dates',
          taxType: TaxType.VAT,
          effectiveFrom: '2026-02-01',
          effectiveTo: '2026-01-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
    it('creates, edits and archives templates without sending or rendering documents', async () => {
      const template = await documents.createDocumentTemplate(context, {
        name: 'QA invoice',
        documentType: DocumentRenderEntityType.INVOICE,
        isDefault: true,
        content: { title: 'QA invoice' },
      });
      expect(await documents.listDocumentTemplates(context)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: template.id })]),
      );
      await documents.updateDocumentTemplate(context, template.id, { name: 'Updated QA invoice' });
      await expect(
        documents.updateDocumentTemplate(otherContext, template.id, { name: 'Forbidden' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await documents.archiveDocumentTemplate(context, template.id);
      expect(await documents.listDocumentTemplates(context)).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: template.id })]),
      );
    });
    it('persists notification preferences without delivering emails', async () => {
      await notifications.updateMyPreference(context, {
        notificationType: NotificationType.APPROVAL_NEEDED,
        inAppEnabled: true,
        emailEnabled: false,
      });
      expect(await notifications.listMyPreferences(context)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            notificationType: NotificationType.APPROVAL_NEEDED,
            inAppEnabled: true,
            emailEnabled: false,
          }),
        ]),
      );
      expect(await notifications.listMyPreferences(otherContext)).toHaveLength(0);
    });
    it('records settings changes in tenant-scoped audit history', async () => {
      const history = await audit.listEvents(context, {});
      expect(history.items.length).toBeGreaterThan(0);
      expect(history.items.some((item) => item.action === 'DOCUMENT_SEQUENCE_UPDATED')).toBe(true);
      const other = await audit.listEvents(otherContext, {});
      expect(other.items.some((item) => item.action === 'DOCUMENT_SEQUENCE_UPDATED')).toBe(false);
    });
    it('persists support consent, revocation and retention only in the QA workspace', async () => {
      const operations = new OperationsService(
        prisma as unknown as PrismaService,
        {} as PlatformCheckoutGatewayService,
      );
      await expect(
        operations.createSupportAccessGrant(context, { reason: '', expiresAt: '2099-01-01' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      const grant = await operations.createSupportAccessGrant(context, {
        supportOperatorEmail: 'support@example.test',
        reason: 'QA verification only',
        expiresAt: '2099-01-01',
      });
      expect(await operations.listSupportAccessGrants(otherContext)).toHaveLength(0);
      await expect(
        operations.revokeSupportAccessGrant(otherContext, grant.id, { reason: 'Forbidden' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        operations.revokeSupportAccessGrant(context, grant.id, { reason: 'QA complete' }),
      ).resolves.toMatchObject({ status: 'REVOKED' });
      await operations.upsertRetentionPolicy(context, {
        subject: TenantRetentionSubject.AUDIT_EVENTS,
        retainForDays: 365,
        legalHold: true,
      });
      expect(await operations.listRetentionPolicies(context)).toEqual(
        expect.arrayContaining([expect.objectContaining({ retainForDays: 365, legalHold: true })]),
      );
      await expect(
        operations.upsertRetentionPolicy(context, {
          subject: TenantRetentionSubject.AUDIT_EVENTS,
          retainForDays: 1,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
    it('queues exports and emails atomically without running external delivery', async () => {
      const operations = new OperationsService(
        prisma as unknown as PrismaService,
        {} as PlatformCheckoutGatewayService,
      );
      const queued = await operations.requestTenantExport(context, { reason: 'QA verification' });
      expect(queued).toMatchObject({ status: 'QUEUED', tenantId: context.tenantId });
      expect(await prisma.backgroundJob.findUnique({ where: { id: queued.jobId } })).toMatchObject({
        tenantId: context.tenantId,
        jobType: 'EXPORT',
      });
      const email = new EmailDispatchService(
        prisma as unknown as PrismaService,
        new ConfigService({ WORKSPACE_EMAIL_ENABLED: 'true' }),
      );
      await expect(
        email.requestEmailDispatch(context, {
          recipientEmail: 'qa@example.test',
          subject: ' ',
          bodyText: 'Test',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      const dispatch = await email.requestEmailDispatch(context, {
        recipientEmail: 'qa@example.test',
        subject: 'QA only',
        bodyText: 'Never delivered: isolated database without workers.',
      });
      expect(await email.listEmailDispatches(context)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: dispatch.id })]),
      );
      await expect(email.getEmailDispatch(otherContext, dispatch.id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(await operations.listPlatformInvoices(context)).toHaveLength(0);
      await expect(operations.getCurrentSubscription(context)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(await tenants.getHealthSummary(context)).toBeDefined();
    });
  },
);
