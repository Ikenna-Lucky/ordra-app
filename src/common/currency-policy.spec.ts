import { BadRequestException } from '@nestjs/common';
import {
  assertBaseCurrencyOnlyCurrency,
  tenantCurrencyPolicy,
} from './currency-policy';

describe('currency policy', () => {
  it('normalizes the tenant base currency when the requested currency matches', () => {
    expect(assertBaseCurrencyOnlyCurrency('usd', 'USD')).toBe('USD');
  });

  it('rejects non-base operational currencies', () => {
    expect(() => assertBaseCurrencyOnlyCurrency('EUR', 'USD')).toThrow(BadRequestException);
  });

  it('describes the simple base-currency-only policy', () => {
    expect(tenantCurrencyPolicy('gbp')).toEqual({
      mode: 'BASE_CURRENCY_ONLY',
      accountingCurrency: 'GBP',
      transactionCurrency: 'GBP',
      multiCurrencyAccounting: false,
    });
  });
});
