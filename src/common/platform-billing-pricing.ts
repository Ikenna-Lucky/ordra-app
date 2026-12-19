import { assertBaseCurrencyOnlyCurrency } from './currency-policy';

type PlanPriceSource = {
  priceMinor: number | null;
  currencyCode: string;
  marketPrices?: Array<{
    priceMinor: number;
    currencyCode: string;
    isActive: boolean;
    marketProfile: {
      code: string;
      name: string;
    };
  }>;
};

type TenantMarketSource = {
  marketProfile?: {
    code: string;
    name: string;
  } | null;
  baseCurrency: string;
};

export function effectivePlanPrice(plan: PlanPriceSource, tenantMarket: TenantMarketSource) {
  assertBaseCurrencyOnlyCurrency(tenantMarket.baseCurrency, 'USD');
  const marketPrice =
    plan.marketPrices?.find(
      (price) =>
        price.isActive &&
        tenantMarket.marketProfile &&
        price.marketProfile.code === tenantMarket.marketProfile.code,
    ) ??
    plan.marketPrices?.find(
      (price) => price.isActive && price.currencyCode === tenantMarket.baseCurrency,
    ) ??
    null;

  if (marketPrice) {
    assertBaseCurrencyOnlyCurrency(marketPrice.currencyCode, tenantMarket.baseCurrency);
    return {
      priceMinor: marketPrice.priceMinor,
      currencyCode: marketPrice.currencyCode,
      market: marketPrice.marketProfile,
      source: 'MARKET_PRICE',
    };
  }

  assertBaseCurrencyOnlyCurrency(plan.currencyCode, tenantMarket.baseCurrency);
  return {
    priceMinor: plan.priceMinor ?? 0,
    currencyCode: plan.currencyCode,
    market: tenantMarket.marketProfile
      ? {
          code: tenantMarket.marketProfile.code,
          name: tenantMarket.marketProfile.name,
        }
      : null,
    source: 'PLAN_DEFAULT',
  };
}
