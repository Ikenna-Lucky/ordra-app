import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import {
  PlatformInvoiceStatus,
  PlatformPaymentProvider,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { createHmac } from 'crypto';
import { PaystackWebhookService } from './paystack-webhook.service';

describe('PaystackWebhookService', () => {
  it('confirms a matching platform invoice and reactivates the tenant subscription', async () => {
    const payload = paystackPayload();
    const tx = transactionClient();
    const prisma = prismaClient(tx);
    const service = new PaystackWebhookService(config(), prisma as never);

    await expect(service.handleWebhook(signedInput(payload))).resolves.toEqual({
      accepted: true,
      processed: true,
    });

    expect(prisma.platformPaymentWebhookEvent.create).toHaveBeenCalledWith({
      data: {
        provider: PlatformPaymentProvider.PAYSTACK,
        providerEventId: 'paystack_event_1',
        eventType: 'charge.success',
        payloadJson: payload,
      },
    });
    expect(tx.platformSubscriptionInvoice.update).toHaveBeenCalledWith({
      where: { id: 'platform_invoice_1' },
      data: {
        status: PlatformInvoiceStatus.CONFIRMED_PAID,
        confirmedPaidAt: new Date('2026-10-07T10:00:00.000Z'),
        paymentProvider: PlatformPaymentProvider.PAYSTACK,
        providerReference: 'ORDRA-INV-001',
        providerConfirmedAt: new Date('2026-10-07T10:00:00.000Z'),
      },
    });
    expect(tx.tenantSubscription.update).toHaveBeenCalledWith({
      where: { id: 'subscription_1' },
      data: {
        status: TenantSubscriptionStatus.ACTIVE,
        graceUntil: null,
      },
    });
    expect(tx.platformAuditEvent.create).toHaveBeenCalledWith({
      data: {
        action: 'PLATFORM_SUBSCRIPTION_INVOICE_CONFIRMED_BY_PAYSTACK',
        entityType: 'PlatformSubscriptionInvoice',
        entityId: 'platform_invoice_1',
        metadata: {
          tenantId: 'tenant_1',
          provider: PlatformPaymentProvider.PAYSTACK,
          reference: 'ORDRA-INV-001',
          amountMinor: 2500000,
          currencyCode: 'NGN',
          eventId: 'webhook_event_1',
        },
      },
    });
  });

  it('rejects requests with invalid Paystack signatures', async () => {
    const service = new PaystackWebhookService(
      config(),
      prismaClient(transactionClient()) as never,
    );

    await expect(
      service.handleWebhook({
        ...signedInput(paystackPayload()),
        signature: 'bad-signature',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('does not confirm an invoice when amount or currency does not match', async () => {
    const payload = paystackPayload({ data: { amount: 100 } });
    const tx = transactionClient();
    const service = new PaystackWebhookService(config(), prismaClient(tx) as never);

    await expect(service.handleWebhook(signedInput(payload))).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(tx.platformSubscriptionInvoice.update).not.toHaveBeenCalled();
    expect(tx.platformPaymentWebhookEvent.update).toHaveBeenCalledWith({
      where: { id: 'webhook_event_1' },
      data: {
        errorMessage: 'Paystack payment amount or currency did not match the invoice.',
      },
    });
  });

  it('records unsupported Paystack events as ignored', async () => {
    const payload = paystackPayload({ event: 'transfer.success' });
    const tx = transactionClient();
    const prisma = prismaClient(tx);
    const service = new PaystackWebhookService(config(), prisma as never);

    await expect(service.handleWebhook(signedInput(payload))).resolves.toEqual({
      accepted: true,
      ignored: true,
    });

    const updateCall = prisma.platformPaymentWebhookEvent.update.mock.calls[0]?.[0];
    expect(updateCall?.data.ignoredAt).toBeInstanceOf(Date);
    expect(updateCall).toMatchObject({
      where: { id: 'webhook_event_1' },
      data: {
        errorMessage: 'Unhandled Paystack event type: transfer.success.',
      },
    });
    expect(tx.platformSubscriptionInvoice.update).not.toHaveBeenCalled();
  });
});

function config() {
  return {
    get: jest.fn((key: string) => {
      if (key === 'PAYMENT_GATEWAY_PROVIDER') {
        return 'paystack';
      }

      if (key === 'PAYSTACK_SECRET_KEY') {
        return 'test_secret';
      }

      return undefined;
    }),
  } as never;
}

function prismaClient(tx: ReturnType<typeof transactionClient>) {
  const updateWebhookEvent = jest
    .fn<Promise<{ id: string }>, [WebhookEventUpdateInput]>()
    .mockResolvedValue({ id: 'webhook_event_1' });

  return {
    platformPaymentWebhookEvent: {
      create: jest.fn().mockResolvedValue({ id: 'webhook_event_1' }),
      update: updateWebhookEvent,
    },
    $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
  };
}

type WebhookEventUpdateInput = {
  where: { id: string };
  data: {
    ignoredAt?: Date;
    processedAt?: Date;
    invoiceId?: string;
    errorMessage?: string;
  };
};

function transactionClient() {
  return {
    platformSubscriptionInvoice: {
      findMany: jest.fn().mockResolvedValue([invoiceFixture()]),
      update: jest
        .fn()
        .mockResolvedValue(invoiceFixture({ status: PlatformInvoiceStatus.CONFIRMED_PAID })),
    },
    platformPaymentWebhookEvent: {
      update: jest.fn().mockResolvedValue({ id: 'webhook_event_1' }),
    },
    tenantSubscription: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'subscription_1',
        tenantId: 'tenant_1',
        status: TenantSubscriptionStatus.PAST_DUE,
      }),
      update: jest.fn().mockResolvedValue({
        id: 'subscription_1',
        status: TenantSubscriptionStatus.ACTIVE,
      }),
    },
    platformAuditEvent: {
      create: jest.fn().mockResolvedValue({ id: 'audit_1' }),
    },
  };
}

function invoiceFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'platform_invoice_1',
    tenantId: 'tenant_1',
    reference: 'ORDRA-INV-001',
    amountMinor: 2500000,
    currencyCode: 'NGN',
    status: PlatformInvoiceStatus.ISSUED,
    ...overrides,
  };
}

function paystackPayload(
  overrides: { event?: string; id?: string; data?: Record<string, unknown> } = {},
) {
  return {
    event: overrides.event ?? 'charge.success',
    id: overrides.id ?? 'paystack_event_1',
    data: {
      id: 12345,
      reference: 'ORDRA-INV-001',
      amount: 2500000,
      currency: 'NGN',
      status: 'success',
      paid_at: '2026-10-07T10:00:00.000Z',
      ...overrides.data,
    },
  };
}

function signedInput(payload: unknown) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = createHmac('sha512', 'test_secret').update(rawBody).digest('hex');

  return {
    payload,
    rawBody,
    signature,
  };
}
