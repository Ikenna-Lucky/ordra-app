import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlatformPaymentProvider } from '@prisma/client';
import { PaystackCheckoutService } from './paystack-checkout.service';
import {
  InitializePlatformCheckoutInput,
  PlatformCheckoutInitialization,
  PlatformPaymentVerification,
} from './platform-checkout.types';
import { StripeCheckoutService } from './stripe-checkout.service';

@Injectable()
export class PlatformCheckoutGatewayService {
  constructor(
    private readonly config: ConfigService,
    private readonly paystack: PaystackCheckoutService,
    private readonly stripe: StripeCheckoutService,
  ) {}

  async initializeCheckout(
    input: InitializePlatformCheckoutInput,
  ): Promise<PlatformCheckoutInitialization> {
    const provider = this.currentProvider();

    if (provider === PlatformPaymentProvider.PAYSTACK) {
      return {
        provider,
        ...(await this.paystack.initializeCheckout(input)),
      };
    }

    if (provider === PlatformPaymentProvider.STRIPE) {
      return {
        provider,
        ...(await this.stripe.initializeCheckout(input)),
      };
    }

    throw new UnauthorizedException('Payment checkout is not enabled.');
  }

  async verifyTransaction(
    provider: PlatformPaymentProvider,
    reference: string,
  ): Promise<PlatformPaymentVerification> {
    if (provider === PlatformPaymentProvider.PAYSTACK) {
      return {
        provider,
        ...(await this.paystack.verifyTransaction(reference)),
      };
    }

    if (provider === PlatformPaymentProvider.STRIPE) {
      return {
        provider,
        ...(await this.stripe.verifyTransaction(reference)),
      };
    }

    throw new UnauthorizedException('Payment provider is not supported.');
  }

  currentProvider() {
    const provider = this.config.get<string>('PAYMENT_GATEWAY_PROVIDER');

    if (provider === 'paystack') {
      return PlatformPaymentProvider.PAYSTACK;
    }

    if (provider === 'stripe') {
      return PlatformPaymentProvider.STRIPE;
    }

    throw new UnauthorizedException('Payment checkout is not enabled.');
  }
}
