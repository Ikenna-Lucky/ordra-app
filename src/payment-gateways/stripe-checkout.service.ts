import { BadGatewayException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InitializePlatformCheckoutInput,
  PlatformCheckoutInitialization,
  PlatformPaymentVerification,
} from './platform-checkout.types';

type StripeCheckoutSessionResponse = {
  id?: string;
  object?: string;
  url?: string | null;
  payment_status?: string;
  status?: string | null;
  amount_total?: number | null;
  currency?: string | null;
  created?: number;
};

@Injectable()
export class StripeCheckoutService {
  constructor(private readonly config: ConfigService) {}

  async initializeCheckout(
    input: InitializePlatformCheckoutInput,
  ): Promise<Omit<PlatformCheckoutInitialization, 'provider'>> {
    const secretKey = this.stripeSecretKey();
    const successUrl = this.config.get<string>('STRIPE_SUCCESS_URL');
    const cancelUrl = this.config.get<string>('STRIPE_CANCEL_URL');

    if (!successUrl || !cancelUrl) {
      throw new UnauthorizedException('Stripe checkout return URLs are not configured.');
    }

    const body = new URLSearchParams({
      mode: 'payment',
      success_url: successUrl,
      cancel_url: cancelUrl,
      client_reference_id: input.reference,
      customer_email: input.email,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': input.currencyCode.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(input.amountMinor),
      'line_items[0][price_data][product_data][name]':
        `Ordra subscription invoice ${input.reference}`,
    });

    for (const [key, value] of Object.entries(input.metadata)) {
      body.append(`metadata[${key}]`, this.metadataValue(value));
    }

    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });

    const responseBody = (await response
      .json()
      .catch(() => null)) as StripeCheckoutSessionResponse | null;

    if (!response.ok) {
      throw new BadGatewayException('Stripe checkout initialization failed.');
    }

    if (!responseBody?.id || !responseBody.url) {
      throw new BadGatewayException('Stripe checkout response was incomplete.');
    }

    return {
      authorizationUrl: responseBody.url,
      accessCode: responseBody.id,
      reference: responseBody.id,
    };
  }

  async verifyTransaction(
    sessionId: string,
  ): Promise<Omit<PlatformPaymentVerification, 'provider'>> {
    const secretKey = this.stripeSecretKey();
    const response = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${secretKey}`,
        },
      },
    );

    const responseBody = (await response
      .json()
      .catch(() => null)) as StripeCheckoutSessionResponse | null;

    if (!response.ok) {
      throw new BadGatewayException('Stripe checkout verification failed.');
    }

    if (!responseBody?.id || typeof responseBody.amount_total !== 'number' || !responseBody.currency) {
      throw new BadGatewayException('Stripe checkout verification response was incomplete.');
    }

    return {
      status: responseBody.payment_status ?? responseBody.status ?? 'unknown',
      reference: responseBody.id,
      amountMinor: responseBody.amount_total,
      currencyCode: responseBody.currency.toUpperCase(),
      paidAt: responseBody.created ? new Date(responseBody.created * 1000) : null,
      gatewayResponse: responseBody.status ?? undefined,
    };
  }

  private stripeSecretKey() {
    if (this.config.get<string>('PAYMENT_GATEWAY_PROVIDER') === 'disabled') {
      throw new UnauthorizedException('Stripe checkout is not enabled.');
    }

    const secretKey = this.config.get<string>('STRIPE_SECRET_KEY');

    if (!secretKey) {
      throw new UnauthorizedException('Stripe secret key is not configured.');
    }

    return secretKey;
  }

  private metadataValue(value: unknown) {
    if (value === null || value === undefined) {
      return '';
    }

    return typeof value === 'string' ? value : JSON.stringify(value);
  }
}
