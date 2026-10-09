import { effectivePlanPrice } from './platform-billing-pricing';

describe('platform billing pricing', () => {
  it('uses an active market price when one is available', () => {
    expect(
      effectivePlanPrice(
        {
          priceMinor: 1500000,
          currencyCode: 'NGN',
          marketPrices: [
            {
              priceMinor: 2900,
              currencyCode: 'USD',
              isActive: true,
              marketProfile: { code: 'US', name: 'United States' },
            },
          ],
        },
        {
          baseCurrency: 'USD',
          marketProfile: { code: 'US', name: 'United States' },
        },
      ),
    ).toEqual({
      priceMinor: 2900,
      currencyCode: 'USD',
      market: { code: 'US', name: 'United States' },
      source: 'MARKET_PRICE',
    });
  });

  it('falls back to the plan default when a market price is not configured', () => {
    expect(
      effectivePlanPrice(
        {
          priceMinor: 1500000,
          currencyCode: 'NGN',
          marketPrices: [],
        },
        {
          baseCurrency: 'NGN',
          marketProfile: { code: 'NG', name: 'Nigeria' },
        },
      ),
    ).toEqual({
      priceMinor: 1500000,
      currencyCode: 'NGN',
      market: { code: 'NG', name: 'Nigeria' },
      source: 'PLAN_DEFAULT',
    });
  });
});
