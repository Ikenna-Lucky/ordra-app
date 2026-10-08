import { tenantCurrencyPolicy } from './currency-policy';
import { taxCompliancePolicy } from './tax-compliance-policy';

export type DocumentLocalizationSource = {
  countryCode: string;
  baseCurrency: string;
  timezone: string;
  locale: string;
  taxLabel?: string | null;
  invoiceComplianceJson?: unknown;
};

export function documentLocalizationSnapshot(source: DocumentLocalizationSource) {
  const currencyCode = source.baseCurrency.toUpperCase();

  return {
    locale: source.locale,
    timezone: source.timezone,
    countryCode: source.countryCode.toUpperCase(),
    currency: {
      code: currencyCode,
      minorUnit: minorUnitForCurrency(currencyCode),
      display: 'SYMBOL',
    },
    dateFormat: 'LOCAL_SHORT',
    numberFormat: 'LOCAL_DECIMAL',
    taxLabel: source.taxLabel ?? null,
    currencyPolicy: tenantCurrencyPolicy(currencyCode),
    taxCompliancePolicy: taxCompliancePolicy(source),
  };
}

export function minorUnitForCurrency(currencyCode: string) {
  switch (currencyCode.toUpperCase()) {
    case 'BHD':
    case 'JOD':
    case 'KWD':
    case 'OMR':
    case 'TND':
      return 3;
    case 'BIF':
    case 'CLP':
    case 'DJF':
    case 'GNF':
    case 'JPY':
    case 'KMF':
    case 'KRW':
    case 'MGA':
    case 'PYG':
    case 'RWF':
    case 'UGX':
    case 'VND':
    case 'VUV':
    case 'XAF':
    case 'XOF':
    case 'XPF':
      return 0;
    default:
      return 2;
  }
}
