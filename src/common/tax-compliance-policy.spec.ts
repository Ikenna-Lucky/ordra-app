import { BadRequestException } from '@nestjs/common';
import { ExternalValidationStatus } from '@prisma/client';
import {
  assertInvoiceComplianceAllowsPosting,
  initialInvoiceExternalValidationStatus,
  taxCompliancePolicy,
} from './tax-compliance-policy';

describe('tax compliance policy', () => {
  it('normalizes default non-blocking market compliance', () => {
    const policy = taxCompliancePolicy({
      countryCode: 'ng',
      taxLabel: 'VAT',
      invoiceComplianceJson: { requiresTaxIdentifier: false, requiresEInvoicing: false },
    });

    expect(policy).toEqual({
      jurisdictionCode: 'NG',
      taxLabel: 'VAT',
      requiresCustomerTaxIdentifier: false,
      invoiceValidation: {
        required: false,
        mode: 'NONE',
        provider: null,
      },
    });
    expect(initialInvoiceExternalValidationStatus(policy)).toBe(
      ExternalValidationStatus.NOT_REQUIRED,
    );
  });

  it('supports blocking external invoice validation policies', () => {
    const policy = taxCompliancePolicy({
      countryCode: 'BR',
      taxLabel: 'VAT',
      invoiceComplianceJson: {
        requiresCustomerTaxIdentifier: true,
        invoiceValidation: { required: true, mode: 'BLOCKING', provider: 'national_tax_api' },
      },
    });

    expect(policy.invoiceValidation).toEqual({
      required: true,
      mode: 'BLOCKING',
      provider: 'NATIONAL_TAX_API',
    });
    expect(initialInvoiceExternalValidationStatus(policy)).toBe(ExternalValidationStatus.PENDING);
    expect(() =>
      assertInvoiceComplianceAllowsPosting(policy, ExternalValidationStatus.PENDING),
    ).toThrow(BadRequestException);
    expect(() =>
      assertInvoiceComplianceAllowsPosting(policy, ExternalValidationStatus.ACCEPTED),
    ).not.toThrow();
  });

  it('allows deferred validation to post without accepted external status', () => {
    const policy = taxCompliancePolicy({
      countryCode: 'EU',
      invoiceComplianceJson: {
        invoiceValidation: { required: true, mode: 'DEFERRED' },
      },
    });

    expect(() =>
      assertInvoiceComplianceAllowsPosting(policy, ExternalValidationStatus.PENDING),
    ).not.toThrow();
  });
});
