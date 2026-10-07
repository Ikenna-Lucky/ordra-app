import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PlatformInvoiceStatus,
  PlatformPaymentProvider,
  Prisma,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { PrismaService } from '../database/prisma.service';

type PaystackWebhookInput = {
  payload: unknown;
  rawBody?: Buffer;
  signature?: string;
};

type PaystackPayload = {
  event?: unknown;
  id?: unknown;
  data?: {
    id?: unknown;
    reference?: unknown;
    amount?: unknown;
    currency?: unknown;
    status?: unknown;
    paid_at?: unknown;
    paidAt?: unknown;
  };
};

@Injectable()
export class PaystackWebhookService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleWebhook(input: PaystackWebhookInput) {
    this.assertPaystackEnabled();
    this.verifySignature(input.rawBody, input.signature);

    const payload = input.payload as PaystackPayload;
    const eventType = this.stringValue(payload.event) ?? 'unknown';
    const providerEventId = this.providerEventId(payload, input.rawBody);

    try {
      const event = await this.prisma.platformPaymentWebhookEvent.create({
        data: {
          provider: PlatformPaymentProvider.PAYSTACK,
          providerEventId,
          eventType,
          payloadJson: this.toJsonObject(input.payload),
        },
      });

      return this.processEvent(event.id, eventType, payload);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        return { accepted: true, duplicate: true };
      }

      throw error;
    }
  }

  private async processEvent(eventId: string, eventType: string, payload: PaystackPayload) {
    if (eventType !== 'charge.success') {
      await this.markEventIgnored(eventId, `Unhandled Paystack event type: ${eventType}.`);
      return { accepted: true, ignored: true };
    }

    const reference = this.stringValue(payload.data?.reference);
    const amountMinor = this.numberValue(payload.data?.amount);
    const currencyCode = this.stringValue(payload.data?.currency)?.toUpperCase();
    const paymentStatus = this.stringValue(payload.data?.status);

    if (!reference || amountMinor === null || !currencyCode) {
      throw new BadRequestException('Paystack webhook payload is missing payment details.');
    }

    if (paymentStatus && paymentStatus !== 'success') {
      await this.markEventIgnored(eventId, `Paystack payment status was ${paymentStatus}.`);
      return { accepted: true, ignored: true };
    }

    const paidAt = this.dateValue(payload.data?.paid_at ?? payload.data?.paidAt) ?? new Date();

    return this.prisma.$transaction(async (tx) => {
      const invoices = await tx.platformSubscriptionInvoice.findMany({
        where: {
          OR: [
            {
              paymentProvider: PlatformPaymentProvider.PAYSTACK,
              providerReference: reference,
            },
            { reference },
          ],
        },
        take: 2,
      });

      if (invoices.length !== 1) {
        await tx.platformPaymentWebhookEvent.update({
          where: { id: eventId },
          data: {
            ignoredAt: new Date(),
            errorMessage:
              invoices.length === 0
                ? 'No platform subscription invoice matched the Paystack reference.'
                : 'Multiple platform subscription invoices matched the Paystack reference.',
          },
        });
        return { accepted: true, ignored: true };
      }

      const invoice = invoices[0];

      if (invoice.amountMinor !== amountMinor || invoice.currencyCode !== currencyCode) {
        await tx.platformPaymentWebhookEvent.update({
          where: { id: eventId },
          data: {
            errorMessage: 'Paystack payment amount or currency did not match the invoice.',
          },
        });
        throw new BadRequestException('Paystack payment does not match the invoice.');
      }

      if (invoice.status !== PlatformInvoiceStatus.CONFIRMED_PAID) {
        await tx.platformSubscriptionInvoice.update({
          where: { id: invoice.id },
          data: {
            status: PlatformInvoiceStatus.CONFIRMED_PAID,
            confirmedPaidAt: paidAt,
            paymentProvider: PlatformPaymentProvider.PAYSTACK,
            providerReference: reference,
            providerConfirmedAt: paidAt,
          },
        });

        await this.activateCurrentSubscription(tx, invoice.tenantId);

        await tx.platformAuditEvent.create({
          data: {
            action: 'PLATFORM_SUBSCRIPTION_INVOICE_CONFIRMED_BY_PAYSTACK',
            entityType: 'PlatformSubscriptionInvoice',
            entityId: invoice.id,
            metadata: {
              tenantId: invoice.tenantId,
              provider: PlatformPaymentProvider.PAYSTACK,
              reference,
              amountMinor,
              currencyCode,
              eventId,
            },
          },
        });
      }

      await tx.platformPaymentWebhookEvent.update({
        where: { id: eventId },
        data: {
          invoiceId: invoice.id,
          processedAt: new Date(),
        },
      });

      return { accepted: true, processed: true };
    });
  }

  private async activateCurrentSubscription(tx: Prisma.TransactionClient, tenantId: string) {
    const subscription = await tx.tenantSubscription.findFirst({
      where: { tenantId },
      orderBy: { currentPeriodEnd: 'desc' },
    });

    if (
      !subscription ||
      subscription.status === TenantSubscriptionStatus.ACTIVE ||
      subscription.status === TenantSubscriptionStatus.CANCELLED
    ) {
      return;
    }

    await tx.tenantSubscription.update({
      where: { id: subscription.id },
      data: {
        status: TenantSubscriptionStatus.ACTIVE,
        graceUntil: null,
      },
    });
  }

  private assertPaystackEnabled() {
    if (this.config.get<string>('PAYMENT_GATEWAY_PROVIDER') !== 'paystack') {
      throw new UnauthorizedException('Paystack webhooks are not enabled.');
    }
  }

  private verifySignature(rawBody: Buffer | undefined, signature: string | undefined) {
    const secretKey = this.config.get<string>('PAYSTACK_SECRET_KEY');

    if (!secretKey || !rawBody || !signature) {
      throw new UnauthorizedException('Paystack webhook signature is required.');
    }

    const expectedSignature = createHmac('sha512', secretKey).update(rawBody).digest('hex');
    const expected = Buffer.from(expectedSignature, 'hex');
    const actual = Buffer.from(signature, 'hex');

    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new UnauthorizedException('Paystack webhook signature is invalid.');
    }
  }

  private providerEventId(payload: PaystackPayload, rawBody: Buffer | undefined) {
    const eventId =
      this.stringValue(payload.id) ??
      this.stringValue(payload.data?.id) ??
      this.stringValue(payload.data?.reference);

    if (eventId) {
      return eventId;
    }

    return createHash('sha256')
      .update(rawBody ?? JSON.stringify(payload))
      .digest('hex');
  }

  private async markEventIgnored(eventId: string, errorMessage: string) {
    await this.prisma.platformPaymentWebhookEvent.update({
      where: { id: eventId },
      data: {
        ignoredAt: new Date(),
        errorMessage,
      },
    });
  }

  private stringValue(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  private numberValue(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  private dateValue(value: unknown) {
    if (typeof value !== 'string' || !value.trim()) {
      return null;
    }

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private toJsonObject(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private isUniqueConstraintError(error: unknown) {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
