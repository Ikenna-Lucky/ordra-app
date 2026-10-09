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
    const provider = this.resolveProvider(input);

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

  resolveProvider(input: Pick<InitializePlatformCheckoutInput, 'currencyCode' | 'enabledPaymentProviders'>) {
    const configuredProvider = this.configuredProvider();
    const enabledProviders = this.enabledProviders(input.enabledPaymentProviders);

    if (configuredProvider) {
      if (enabledProviders.size > 0 && !enabledProviders.has(configuredProvider)) {
        throw new UnauthorizedException('Configured payment provider is not enabled for this market.');
      }

      return configuredProvider;
    }

    if (enabledProviders.size > 0) {
      return this.preferredProvider(input.currencyCode, enabledProviders);
    }

    return this.preferredProvider(input.currencyCode, new Set(Object.values(PlatformPaymentProvider)));
  }

  private configuredProvider() {
    const provider = this.config.get<string>('PAYMENT_GATEWAY_PROVIDER');

    if (provider === 'paystack') {
      return PlatformPaymentProvider.PAYSTACK;
    }

    if (provider === 'stripe') {
      return PlatformPaymentProvider.STRIPE;
    }

    if (provider === 'auto') {
      return null;
    }

    if (!provider || provider === 'disabled') {
      throw new UnauthorizedException('Payment checkout is not enabled.');
    }

    throw new UnauthorizedException('Payment provider is not supported.');
  }

  private preferredProvider(currencyCode: string, enabledProviders: Set<PlatformPaymentProvider>) {
    const currency = currencyCode.trim().toUpperCase();

    if (currency === 'NGN' && enabledProviders.has(PlatformPaymentProvider.PAYSTACK)) {
      return PlatformPaymentProvider.PAYSTACK;
    }

    if (enabledProviders.has(PlatformPaymentProvider.STRIPE)) {
      return PlatformPaymentProvider.STRIPE;
    }

    if (enabledProviders.has(PlatformPaymentProvider.PAYSTACK)) {
      return PlatformPaymentProvider.PAYSTACK;
    }

    throw new UnauthorizedException('No payment provider is available for this market.');
  }

  private enabledProviders(providers: string[] | undefined) {
    const enabled = new Set<PlatformPaymentProvider>();

    for (const provider of providers ?? []) {
      if (provider === PlatformPaymentProvider.PAYSTACK) {
        enabled.add(PlatformPaymentProvider.PAYSTACK);
      }

      if (provider === PlatformPaymentProvider.STRIPE) {
        enabled.add(PlatformPaymentProvider.STRIPE);
      }
    }

    return enabled;
  }
}
