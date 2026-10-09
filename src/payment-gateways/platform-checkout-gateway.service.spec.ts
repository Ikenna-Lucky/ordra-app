import { UnauthorizedException } from '@nestjs/common';
import { PlatformPaymentProvider } from '@prisma/client';
import { PaystackCheckoutService } from './paystack-checkout.service';
import { PlatformCheckoutGatewayService } from './platform-checkout-gateway.service';
import { StripeCheckoutService } from './stripe-checkout.service';

describe('PlatformCheckoutGatewayService', () => {
  it('routes NGN market payments to Paystack when available', async () => {
    const paystack = {
      initializeCheckout: jest.fn().mockResolvedValue({
        authorizationUrl: 'https://checkout.paystack.com/access_code',
        accessCode: 'access_code',
        reference: 'ORDRA-INV-001',
      }),
    };
    const stripe = { initializeCheckout: jest.fn() };
    const service = new PlatformCheckoutGatewayService(
      config({ PAYMENT_GATEWAY_PROVIDER: 'auto' }) as never,
      paystack as never,
      stripe as never,
    );

    await expect(
      service.initializeCheckout(checkoutInput({ currencyCode: 'NGN' })),
    ).resolves.toEqual({
      provider: PlatformPaymentProvider.PAYSTACK,
      authorizationUrl: 'https://checkout.paystack.com/access_code',
      accessCode: 'access_code',
      reference: 'ORDRA-INV-001',
    });

    expect(paystack.initializeCheckout).toHaveBeenCalledWith(checkoutInput({ currencyCode: 'NGN' }));
    expect(stripe.initializeCheckout).not.toHaveBeenCalled();
  });

  it('routes global currencies to Stripe when enabled', async () => {
    const paystack = { initializeCheckout: jest.fn() };
    const stripe = {
      initializeCheckout: jest.fn().mockResolvedValue({
        authorizationUrl: 'https://checkout.stripe.com/c/pay/cs_test_123',
        accessCode: 'cs_test_123',
        reference: 'cs_test_123',
      }),
    };
    const service = new PlatformCheckoutGatewayService(
      config({ PAYMENT_GATEWAY_PROVIDER: 'auto' }) as never,
      paystack as never,
      stripe as never,
    );

    await expect(
      service.initializeCheckout(
        checkoutInput({
          currencyCode: 'USD',
          enabledPaymentProviders: [PlatformPaymentProvider.STRIPE],
        }),
      ),
    ).resolves.toMatchObject({
      provider: PlatformPaymentProvider.STRIPE,
      reference: 'cs_test_123',
    });

    expect(stripe.initializeCheckout).toHaveBeenCalledTimes(1);
    expect(paystack.initializeCheckout).not.toHaveBeenCalled();
  });

  it('rejects an explicit provider that is not enabled for the tenant market', async () => {
    const service = new PlatformCheckoutGatewayService(
      config({ PAYMENT_GATEWAY_PROVIDER: 'paystack' }) as never,
      {} as PaystackCheckoutService,
      {} as StripeCheckoutService,
    );

    await expect(
      service.initializeCheckout(
        checkoutInput({
          currencyCode: 'USD',
          enabledPaymentProviders: [PlatformPaymentProvider.STRIPE],
        }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

function checkoutInput(overrides: Partial<Parameters<PlatformCheckoutGatewayService['initializeCheckout']>[0]> = {}) {
  return {
    email: 'billing@tenant.test',
    amountMinor: 2500000,
    currencyCode: 'NGN',
    reference: 'ORDRA-INV-001',
    marketCode: 'NG',
    enabledPaymentProviders: [
      PlatformPaymentProvider.PAYSTACK,
      PlatformPaymentProvider.STRIPE,
    ],
    metadata: { invoiceId: 'platform_invoice_1' },
    ...overrides,
  };
}

function config(values: Record<string, string | undefined>) {
  return {
    get: jest.fn((key: string) => values[key]),
  };
}
