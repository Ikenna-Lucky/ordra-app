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

  it('rejects other currencies even when they match the workspace currency', () => {
    expect(() => assertBaseCurrencyOnlyCurrency('NGN', 'NGN')).toThrow(BadRequestException);
    expect(() => assertBaseCurrencyOnlyCurrency('USD', 'NGN')).toThrow(BadRequestException);
  });

  it('describes the currency recorded on a historical document without relabelling it', () => {
    expect(tenantCurrencyPolicy('gbp')).toEqual({
      mode: 'BASE_CURRENCY_ONLY',
      accountingCurrency: 'GBP',
      transactionCurrency: 'GBP',
      multiCurrencyAccounting: false,
    });
  });
});
