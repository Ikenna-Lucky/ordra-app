import { BadGatewayException, UnauthorizedException } from '@nestjs/common';
import { StripeCheckoutService } from './stripe-checkout.service';

describe('StripeCheckoutService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('initializes checkout through Stripe using hosted checkout sessions', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        id: 'cs_test_123',
        url: 'https://checkout.stripe.com/c/pay/cs_test_123',
      }),
    });
    global.fetch = fetchMock as never;
    const service = new StripeCheckoutService(config() as never);

    await expect(
      service.initializeCheckout({
        email: 'billing@tenant.test',
        amountMinor: 2500000,
        currencyCode: 'USD',
        reference: 'ORDRA-INV-001',
        metadata: { invoiceId: 'platform_invoice_1' },
      }),
    ).resolves.toEqual({
      authorizationUrl: 'https://checkout.stripe.com/c/pay/cs_test_123',
      accessCode: 'cs_test_123',
      reference: 'cs_test_123',
    });

    const [url, request] = firstFetchCall(fetchMock);
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(request.body.get('mode')).toBe('payment');
    expect(request.body.get('client_reference_id')).toBe('ORDRA-INV-001');
    expect(request.body.get('line_items[0][price_data][currency]')).toBe('usd');
    expect(request.body.get('line_items[0][price_data][unit_amount]')).toBe('2500000');
    expect(request.body.get('metadata[invoiceId]')).toBe('platform_invoice_1');
  });

  it('rejects checkout initialization when Stripe is disabled', async () => {
    const service = new StripeCheckoutService(
      config({ PAYMENT_GATEWAY_PROVIDER: 'disabled' }) as never,
    );

    await expect(
      service.initializeCheckout({
        email: 'billing@tenant.test',
        amountMinor: 2500000,
        currencyCode: 'USD',
        reference: 'ORDRA-INV-001',
        metadata: {},
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects incomplete Stripe checkout responses', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({ id: 'cs_test_123' }),
    }) as never;
    const service = new StripeCheckoutService(config() as never);

    await expect(
      service.initializeCheckout({
        email: 'billing@tenant.test',
        amountMinor: 2500000,
        currencyCode: 'USD',
        reference: 'ORDRA-INV-001',
        metadata: {},
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('verifies a Stripe checkout session by session id', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        id: 'cs_test_123',
        payment_status: 'paid',
        status: 'complete',
        amount_total: 2500000,
        currency: 'usd',
        created: 1791374400,
      }),
    });
    global.fetch = fetchMock as never;
    const service = new StripeCheckoutService(config() as never);

    await expect(service.verifyTransaction('cs_test_123')).resolves.toEqual({
      status: 'paid',
      reference: 'cs_test_123',
      amountMinor: 2500000,
      currencyCode: 'USD',
      paidAt: new Date(1791374400 * 1000),
      gatewayResponse: 'complete',
    });

    const [url] = firstFetchCall(fetchMock);
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions/cs_test_123');
  });
});

function firstFetchCall(fetchMock: jest.Mock) {
  return fetchMock.mock.calls[0] as [string, { body: URLSearchParams }];
}

function config(overrides: Record<string, string | undefined> = {}) {
  const values: Record<string, string | undefined> = {
    PAYMENT_GATEWAY_PROVIDER: 'stripe',
    STRIPE_SECRET_KEY: 'sk_test_secret',
    STRIPE_SUCCESS_URL: 'https://app.ordra.test/billing/stripe/success',
    STRIPE_CANCEL_URL: 'https://app.ordra.test/billing/stripe/cancel',
    ...overrides,
  };

  return {
    get: jest.fn((key: string) => values[key]),
  };
}
