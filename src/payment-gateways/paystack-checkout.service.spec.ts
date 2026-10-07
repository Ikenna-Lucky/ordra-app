import { BadGatewayException, UnauthorizedException } from '@nestjs/common';
import { PaystackCheckoutService } from './paystack-checkout.service';

describe('PaystackCheckoutService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('initializes checkout through Paystack using backend credentials', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        status: true,
        data: {
          authorization_url: 'https://checkout.paystack.com/access_code',
          access_code: 'access_code',
          reference: 'ORDRA-INV-001',
        },
      }),
    });
    global.fetch = fetchMock as never;
    const service = new PaystackCheckoutService(config() as never);

    await expect(
      service.initializeCheckout({
        email: 'billing@tenant.test',
        amountMinor: 2500000,
        currencyCode: 'NGN',
        reference: 'ORDRA-INV-001',
        metadata: { invoiceId: 'platform_invoice_1' },
      }),
    ).resolves.toEqual({
      authorizationUrl: 'https://checkout.paystack.com/access_code',
      accessCode: 'access_code',
      reference: 'ORDRA-INV-001',
    });

    expect(fetchMock).toHaveBeenCalledWith('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test_secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: 'billing@tenant.test',
        amount: '2500000',
        currency: 'NGN',
        reference: 'ORDRA-INV-001',
        metadata: JSON.stringify({ invoiceId: 'platform_invoice_1' }),
        callback_url: 'https://app.ordra.test/billing/paystack/callback',
      }),
    });
  });

  it('rejects checkout initialization when Paystack is disabled', async () => {
    const service = new PaystackCheckoutService(
      config({ PAYMENT_GATEWAY_PROVIDER: 'disabled' }) as never,
    );

    await expect(
      service.initializeCheckout({
        email: 'billing@tenant.test',
        amountMinor: 2500000,
        currencyCode: 'NGN',
        reference: 'ORDRA-INV-001',
        metadata: {},
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects incomplete Paystack responses', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({ status: true, data: {} }),
    }) as never;
    const service = new PaystackCheckoutService(config() as never);

    await expect(
      service.initializeCheckout({
        email: 'billing@tenant.test',
        amountMinor: 2500000,
        currencyCode: 'NGN',
        reference: 'ORDRA-INV-001',
        metadata: {},
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('verifies a Paystack transaction by reference', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        status: true,
        data: {
          status: 'success',
          reference: 'ORDRA-INV-001',
          amount: 2500000,
          currency: 'NGN',
          paid_at: '2026-10-07T12:00:00.000Z',
          gateway_response: 'Successful',
        },
      }),
    });
    global.fetch = fetchMock as never;
    const service = new PaystackCheckoutService(config() as never);

    await expect(service.verifyTransaction('ORDRA-INV-001')).resolves.toEqual({
      status: 'success',
      reference: 'ORDRA-INV-001',
      amountMinor: 2500000,
      currencyCode: 'NGN',
      paidAt: new Date('2026-10-07T12:00:00.000Z'),
      gatewayResponse: 'Successful',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.paystack.co/transaction/verify/ORDRA-INV-001',
      {
        method: 'GET',
        headers: {
          Authorization: 'Bearer test_secret',
        },
      },
    );
  });

  it('rejects incomplete Paystack verification responses', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({ status: true, data: { status: 'success' } }),
    }) as never;
    const service = new PaystackCheckoutService(config() as never);

    await expect(service.verifyTransaction('ORDRA-INV-001')).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });
});

function config(overrides: Record<string, string | undefined> = {}) {
  const values: Record<string, string | undefined> = {
    PAYMENT_GATEWAY_PROVIDER: 'paystack',
    PAYSTACK_SECRET_KEY: 'test_secret',
    PAYSTACK_CALLBACK_URL: 'https://app.ordra.test/billing/paystack/callback',
    ...overrides,
  };

  return {
    get: jest.fn((key: string) => values[key]),
  };
}
