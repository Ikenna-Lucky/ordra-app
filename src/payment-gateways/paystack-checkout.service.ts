import { BadGatewayException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type InitializePaystackCheckoutInput = {
  email: string;
  amountMinor: number;
  currencyCode: string;
  reference: string;
  metadata: Record<string, unknown>;
};

export type PaystackCheckoutInitialization = {
  authorizationUrl: string;
  accessCode: string;
  reference: string;
};

type PaystackInitializeResponse = {
  status?: boolean;
  message?: string;
  data?: {
    authorization_url?: string;
    access_code?: string;
    reference?: string;
  };
};

@Injectable()
export class PaystackCheckoutService {
  constructor(private readonly config: ConfigService) {}

  async initializeCheckout(
    input: InitializePaystackCheckoutInput,
  ): Promise<PaystackCheckoutInitialization> {
    const secretKey = this.paystackSecretKey();
    const body = {
      email: input.email,
      amount: String(input.amountMinor),
      currency: input.currencyCode,
      reference: input.reference,
      metadata: JSON.stringify(input.metadata),
      ...(this.config.get<string>('PAYSTACK_CALLBACK_URL')
        ? { callback_url: this.config.get<string>('PAYSTACK_CALLBACK_URL') }
        : {}),
    };

    const response = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const responseBody = (await response
      .json()
      .catch(() => null)) as PaystackInitializeResponse | null;

    if (!response.ok || responseBody?.status !== true) {
      throw new BadGatewayException(
        responseBody?.message ?? 'Paystack checkout initialization failed.',
      );
    }

    const authorizationUrl = responseBody.data?.authorization_url;
    const accessCode = responseBody.data?.access_code;
    const reference = responseBody.data?.reference;

    if (!authorizationUrl || !accessCode || !reference) {
      throw new BadGatewayException('Paystack checkout response was incomplete.');
    }

    if (reference !== input.reference) {
      throw new BadGatewayException('Paystack checkout reference did not match the invoice.');
    }

    return {
      authorizationUrl,
      accessCode,
      reference,
    };
  }

  private paystackSecretKey() {
    if (this.config.get<string>('PAYMENT_GATEWAY_PROVIDER') !== 'paystack') {
      throw new UnauthorizedException('Paystack checkout is not enabled.');
    }

    const secretKey = this.config.get<string>('PAYSTACK_SECRET_KEY');

    if (!secretKey) {
      throw new UnauthorizedException('Paystack secret key is not configured.');
    }

    return secretKey;
  }
}
