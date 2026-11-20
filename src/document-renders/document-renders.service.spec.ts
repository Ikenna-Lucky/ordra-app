import { BackgroundJobType, DocumentRenderEntityType, DocumentRenderStatus } from '@prisma/client';
import { DocumentRendersService } from './document-renders.service';

type BackgroundJobCreateInput = {
  data: {
    tenantId: string;
    jobType: BackgroundJobType;
    createdByUserId?: string;
    payloadJson: {
      entityType: DocumentRenderEntityType;
      entityId: string;
      localization: {
        locale: string;
        timezone: string;
        countryCode: string;
        currency: { code: string; minorUnit: number; display: string };
        taxLabel: string | null;
      };
    };
  };
};

type AuditEventCreateInput = {
  data: {
    action: string;
    metadata: {
      localization: {
        locale: string;
        timezone: string;
        currencyCode: string;
        taxLabel: string | null;
      };
    };
  };
};

describe('DocumentRendersService', () => {
  it('queues document renders with a tenant localization snapshot', async () => {
    const backgroundJobCreate = jest
      .fn<Promise<{ id: string }>, [BackgroundJobCreateInput]>()
      .mockResolvedValue({ id: 'job_1' });
    const auditEventCreate = jest
      .fn<Promise<{ id: string }>, [AuditEventCreateInput]>()
      .mockResolvedValue({ id: 'audit_1' });
    const tx = {
      membership: {
        findFirst: jest
          .fn()
          .mockResolvedValue({
            roles: [
              {
                role: {
                  tenantId: 'tenant_1',
                  permissions: ['documents.manage', 'locations.all', 'sales.orders.read'].map(
                    (key) => ({ permission: { key } }),
                  ),
                },
              },
            ],
          }),
      },
      invoice: {
        findFirst: jest.fn().mockResolvedValue({ id: 'invoice_1' }),
      },
      tenantMarketSettings: {
        findUnique: jest.fn().mockResolvedValue({
          countryCode: 'US',
          baseCurrency: 'USD',
          timezone: 'America/New_York',
          locale: 'en-US',
          taxLabel: 'Sales tax',
          invoiceComplianceJson: {
            invoiceValidation: { required: false, mode: 'NONE', provider: null },
          },
        }),
      },
      backgroundJob: {
        create: backgroundJobCreate,
      },
      documentRender: {
        create: jest.fn().mockResolvedValue({
          id: 'render_1',
          tenantId: 'tenant_1',
          entityType: DocumentRenderEntityType.INVOICE,
          entityId: 'invoice_1',
          status: DocumentRenderStatus.QUEUED,
          jobId: 'job_1',
        }),
      },
      auditEvent: {
        create: auditEventCreate,
      },
    };
    const prisma = {
      $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
      ),
    };
    const service = new DocumentRendersService(prisma as never);

    await expect(
      service.requestDocumentRender(
        { tenantId: 'tenant_1', userId: 'user_1', membershipId: 'member_1' },
        { entityType: DocumentRenderEntityType.INVOICE, entityId: 'invoice_1' },
      ),
    ).resolves.toMatchObject({
      id: 'render_1',
      jobId: 'job_1',
    });

    expect(backgroundJobCreate.mock.calls[0][0].data).toMatchObject({
      tenantId: 'tenant_1',
      jobType: BackgroundJobType.DOCUMENT_RENDER,
      createdByUserId: 'user_1',
      payloadJson: {
        entityType: DocumentRenderEntityType.INVOICE,
        entityId: 'invoice_1',
        localization: {
          locale: 'en-US',
          timezone: 'America/New_York',
          countryCode: 'US',
          currency: { code: 'USD', minorUnit: 2, display: 'SYMBOL' },
          taxLabel: 'Sales tax',
        },
      },
    });
    expect(auditEventCreate.mock.calls[0][0].data).toMatchObject({
      action: 'DOCUMENT_RENDER_REQUESTED',
      metadata: {
        localization: {
          locale: 'en-US',
          timezone: 'America/New_York',
          currencyCode: 'USD',
          taxLabel: 'Sales tax',
        },
      },
    });
  });
});
