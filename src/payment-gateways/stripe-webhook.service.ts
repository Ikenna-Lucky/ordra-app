import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PlatformInvoiceStatus,
  PlatformPaymentProvider,
  Prisma,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { createHmac, timingSafeEqual } from 'crypto';
import { PrismaService } from '../database/prisma.service';

type StripeWebhookInput = {
  payload: unknown;
  rawBody?: Buffer;
  signature?: string;
};

type StripePayload = {
  id?: unknown;
  type?: unknown;
  data?: {
    object?: {
      id?: unknown;
      client_reference_id?: unknown;
      amount_total?: unknown;
      currency?: unknown;
      payment_status?: unknown;
      status?: unknown;
      created?: unknown;
    };
  };
};

@Injectable()
export class StripeWebhookService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleWebhook(input: StripeWebhookInput) {
    this.assertStripeEnabled();
    this.verifySignature(input.rawBody, input.signature);

    const payload = input.payload as StripePayload;
    const eventType = this.stringValue(payload.type) ?? 'unknown';
    const providerEventId = this.stringValue(payload.id);

    if (!providerEventId) {
      throw new BadRequestException('Stripe webhook payload is missing an event id.');
    }

    try {
      const event = await this.prisma.platformPaymentWebhookEvent.create({
        data: {
          provider: PlatformPaymentProvider.STRIPE,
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

  private async processEvent(eventId: string, eventType: string, payload: StripePayload) {
    if (eventType !== 'checkout.session.completed') {
      await this.markEventIgnored(eventId, `Unhandled Stripe event type: ${eventType}.`);
      return { accepted: true, ignored: true };
    }

    const session = payload.data?.object;
    const sessionId = this.stringValue(session?.id);
    const invoiceReference = this.stringValue(session?.client_reference_id);
    const amountMinor = this.numberValue(session?.amount_total);
    const currencyCode = this.stringValue(session?.currency)?.toUpperCase();
    const paymentStatus = this.stringValue(session?.payment_status);
    const createdAt = this.numberValue(session?.created);

    if (!sessionId || amountMinor === null || !currencyCode) {
      throw new BadRequestException('Stripe webhook payload is missing payment details.');
    }

    if (paymentStatus !== 'paid') {
      await this.markEventIgnored(eventId, `Stripe checkout payment status was ${paymentStatus}.`);
      return { accepted: true, ignored: true };
    }

    const paidAt = createdAt ? new Date(createdAt * 1000) : new Date();

    return this.prisma.$transaction(async (tx) => {
      const invoices = await tx.platformSubscriptionInvoice.findMany({
        where: {
          OR: [
            {
              paymentProvider: PlatformPaymentProvider.STRIPE,
              providerReference: sessionId,
            },
            ...(invoiceReference ? [{ reference: invoiceReference }] : []),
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
                ? 'No platform subscription invoice matched the Stripe checkout session.'
                : 'Multiple platform subscription invoices matched the Stripe checkout session.',
          },
        });
        return { accepted: true, ignored: true };
      }

      const invoice = invoices[0];

      if (invoice.amountMinor !== amountMinor || invoice.currencyCode !== currencyCode) {
        await tx.platformPaymentWebhookEvent.update({
          where: { id: eventId },
          data: {
            errorMessage: 'Stripe payment amount or currency did not match the invoice.',
          },
        });
        throw new BadRequestException('Stripe payment does not match the invoice.');
      }

      if (invoice.status !== PlatformInvoiceStatus.CONFIRMED_PAID) {
        await tx.platformSubscriptionInvoice.update({
          where: { id: invoice.id },
          data: {
            status: PlatformInvoiceStatus.CONFIRMED_PAID,
            confirmedPaidAt: paidAt,
            paymentProvider: PlatformPaymentProvider.STRIPE,
            providerReference: sessionId,
            providerConfirmedAt: paidAt,
          },
        });

        await this.activateCurrentSubscription(tx, invoice.tenantId);

        await tx.platformAuditEvent.create({
          data: {
            action: 'PLATFORM_SUBSCRIPTION_INVOICE_CONFIRMED_BY_STRIPE',
            entityType: 'PlatformSubscriptionInvoice',
            entityId: invoice.id,
            metadata: {
              tenantId: invoice.tenantId,
              provider: PlatformPaymentProvider.STRIPE,
              reference: sessionId,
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

  private assertStripeEnabled() {
    if (this.config.get<string>('PAYMENT_GATEWAY_PROVIDER') !== 'stripe') {
      throw new UnauthorizedException('Stripe webhooks are not enabled.');
    }
  }

  private verifySignature(rawBody: Buffer | undefined, signature: string | undefined) {
    const webhookSecret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');

    if (!webhookSecret || !rawBody || !signature) {
      throw new UnauthorizedException('Stripe webhook signature is required.');
    }

    const timestamp = this.signaturePart(signature, 't');
    const actualSignature = this.signaturePart(signature, 'v1');

    if (!timestamp || !actualSignature) {
      throw new UnauthorizedException('Stripe webhook signature is invalid.');
    }

    const expectedSignature = createHmac('sha256', webhookSecret)
      .update(`${timestamp}.${rawBody.toString('utf8')}`)
      .digest('hex');

    const expected = Buffer.from(expectedSignature, 'hex');
    const actual = Buffer.from(actualSignature, 'hex');

    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new UnauthorizedException('Stripe webhook signature is invalid.');
    }
  }

  private signaturePart(signature: string, key: string) {
    return (
      signature
        .split(',')
        .map((part) => part.split('='))
        .find(([partKey]) => partKey === key)?.[1] ?? null
    );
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

  private toJsonObject(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private isUniqueConstraintError(error: unknown) {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
