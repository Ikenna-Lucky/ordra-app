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
          currencyCode: 'USD',
          marketPrices: [],
        },
        {
          baseCurrency: 'USD',
          marketProfile: { code: 'NG', name: 'Nigeria' },
        },
      ),
    ).toEqual({
      priceMinor: 1500000,
      currencyCode: 'USD',
      market: { code: 'NG', name: 'Nigeria' },
      source: 'PLAN_DEFAULT',
    });
  });

  it('refuses a non-USD plan price instead of creating a non-USD subscription invoice', () => {
    expect(() => effectivePlanPrice(
      { priceMinor: 5000, currencyCode: 'NGN' },
      { baseCurrency: 'USD' },
    )).toThrow('Ordra supports US dollars (USD) only.');
    expect(() => effectivePlanPrice(
      {
        priceMinor: 5000, currencyCode: 'USD',
        marketPrices: [{ priceMinor: 5000, currencyCode: 'EUR', isActive: true,
          marketProfile: { code: 'US', name: 'United States' } }],
      },
      { baseCurrency: 'USD', marketProfile: { code: 'US', name: 'United States' } },
    )).toThrow('Ordra supports US dollars (USD) only.');
  });
});
