import {
  documentLocalizationSnapshot,
  minorUnitForCurrency,
} from './document-localization';

describe('document localization', () => {
  it('builds a tenant document localization snapshot', () => {
    expect(
      documentLocalizationSnapshot({
        countryCode: 'ng',
        baseCurrency: 'ngn',
        timezone: 'Africa/Lagos',
        locale: 'en-NG',
        taxLabel: 'VAT',
        invoiceComplianceJson: {
          invoiceValidation: { required: false, mode: 'NONE', provider: null },
        },
      }),
    ).toEqual({
      locale: 'en-NG',
      timezone: 'Africa/Lagos',
      countryCode: 'NG',
      currency: {
        code: 'NGN',
        minorUnit: 2,
        display: 'SYMBOL',
      },
      dateFormat: 'LOCAL_SHORT',
      numberFormat: 'LOCAL_DECIMAL',
      taxLabel: 'VAT',
      currencyPolicy: {
        mode: 'BASE_CURRENCY_ONLY',
        accountingCurrency: 'NGN',
        transactionCurrency: 'NGN',
        multiCurrencyAccounting: false,
      },
      taxCompliancePolicy: {
        jurisdictionCode: 'NG',
        taxLabel: 'VAT',
        requiresCustomerTaxIdentifier: false,
        invoiceValidation: {
          required: false,
          mode: 'NONE',
          provider: null,
        },
      },
    });
  });

  it('uses known zero and three-decimal currency minor units', () => {
    expect(minorUnitForCurrency('JPY')).toBe(0);
    expect(minorUnitForCurrency('KWD')).toBe(3);
    expect(minorUnitForCurrency('USD')).toBe(2);
  });
});
