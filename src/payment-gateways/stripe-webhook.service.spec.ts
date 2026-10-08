import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import {
  PlatformInvoiceStatus,
  PlatformPaymentProvider,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { createHmac } from 'crypto';
import { StripeWebhookService } from './stripe-webhook.service';

describe('StripeWebhookService', () => {
  it('confirms a matching platform invoice and reactivates the tenant subscription', async () => {
    const payload = stripePayload();
    const tx = transactionClient();
    const prisma = prismaClient(tx);
    const service = new StripeWebhookService(config(), prisma as never);

    await expect(service.handleWebhook(signedInput(payload))).resolves.toEqual({
      accepted: true,
      processed: true,
    });

    expect(prisma.platformPaymentWebhookEvent.create).toHaveBeenCalledWith({
      data: {
        provider: PlatformPaymentProvider.STRIPE,
        providerEventId: 'evt_1',
        eventType: 'checkout.session.completed',
        payloadJson: payload,
      },
    });
    expect(tx.platformSubscriptionInvoice.update).toHaveBeenCalledWith({
      where: { id: 'platform_invoice_1' },
      data: {
        status: PlatformInvoiceStatus.CONFIRMED_PAID,
        confirmedPaidAt: new Date(1791374400 * 1000),
        paymentProvider: PlatformPaymentProvider.STRIPE,
        providerReference: 'cs_test_123',
        providerConfirmedAt: new Date(1791374400 * 1000),
      },
    });
    expect(tx.tenantSubscription.update).toHaveBeenCalledWith({
      where: { id: 'subscription_1' },
      data: {
        status: TenantSubscriptionStatus.ACTIVE,
        graceUntil: null,
      },
    });
  });

  it('rejects requests with invalid Stripe signatures', async () => {
    const service = new StripeWebhookService(config(), prismaClient(transactionClient()) as never);

    await expect(
      service.handleWebhook({
        ...signedInput(stripePayload()),
        signature: 't=1791374400,v1=bad',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('does not confirm an invoice when amount or currency does not match', async () => {
    const payload = stripePayload({ amountTotal: 100 });
    const tx = transactionClient();
    const service = new StripeWebhookService(config(), prismaClient(tx) as never);

    await expect(service.handleWebhook(signedInput(payload))).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(tx.platformSubscriptionInvoice.update).not.toHaveBeenCalled();
    expect(tx.platformPaymentWebhookEvent.update).toHaveBeenCalledWith({
      where: { id: 'webhook_event_1' },
      data: {
        errorMessage: 'Stripe payment amount or currency did not match the invoice.',
      },
    });
  });
});

function config() {
  return {
    get: jest.fn((key: string) => {
      if (key === 'PAYMENT_GATEWAY_PROVIDER') {
        return 'stripe';
      }

      if (key === 'STRIPE_WEBHOOK_SECRET') {
        return 'whsec_test_secret';
      }

      return undefined;
    }),
  } as never;
}

function prismaClient(tx: ReturnType<typeof transactionClient>) {
  return {
    platformPaymentWebhookEvent: {
      create: jest.fn().mockResolvedValue({ id: 'webhook_event_1' }),
      update: jest.fn().mockResolvedValue({ id: 'webhook_event_1' }),
    },
    $transaction: jest.fn(<T>(callback: (txClient: typeof tx) => Promise<T>) => callback(tx)),
  };
}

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
    currencyCode: 'USD',
    status: PlatformInvoiceStatus.ISSUED,
    ...overrides,
  };
}

function stripePayload(overrides: { amountTotal?: number; currency?: string } = {}) {
  return {
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_test_123',
        client_reference_id: 'ORDRA-INV-001',
        amount_total: overrides.amountTotal ?? 2500000,
        currency: overrides.currency ?? 'usd',
        payment_status: 'paid',
        status: 'complete',
        created: 1791374400,
      },
    },
  };
}

function signedInput(payload: unknown) {
  const timestamp = '1791374400';
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = createHmac('sha256', 'whsec_test_secret')
    .update(`${timestamp}.${rawBody.toString('utf8')}`)
    .digest('hex');

  return {
    payload,
    rawBody,
    signature: `t=${timestamp},v1=${signature}`,
  };
}
