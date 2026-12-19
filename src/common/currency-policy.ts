import { BadRequestException } from '@nestjs/common';

export const BASE_CURRENCY_ONLY_MODE = 'BASE_CURRENCY_ONLY';

export function normalizeCurrencyCode(currencyCode: string) {
  return currencyCode.trim().toUpperCase();
}

export function assertBaseCurrencyOnlyCurrency(
  requestedCurrencyCode: string,
  baseCurrency: string,
) {
  const normalizedRequested = normalizeCurrencyCode(requestedCurrencyCode);
  const normalizedBase = normalizeCurrencyCode(baseCurrency);

  if (normalizedRequested !== 'USD' || normalizedBase !== 'USD') {
    throw new BadRequestException(
      'Ordra supports US dollars (USD) only.',
    );
  }

  return normalizedBase;
}

export function tenantCurrencyPolicy(baseCurrency: string) {
  const normalizedBase = normalizeCurrencyCode(baseCurrency);

  return {
    mode: BASE_CURRENCY_ONLY_MODE,
    accountingCurrency: normalizedBase,
    transactionCurrency: normalizedBase,
    multiCurrencyAccounting: false,
  };
}
