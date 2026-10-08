import { BadRequestException } from '@nestjs/common';
import { ExternalValidationStatus } from '@prisma/client';

export type InvoiceValidationMode = 'NONE' | 'DEFERRED' | 'BLOCKING';

export type TaxCompliancePolicy = {
  jurisdictionCode: string;
  taxLabel: string | null;
  requiresCustomerTaxIdentifier: boolean;
  invoiceValidation: {
    required: boolean;
    mode: InvoiceValidationMode;
    provider: string | null;
  };
};

type ComplianceSource = {
  countryCode: string;
  taxLabel?: string | null;
  invoiceComplianceJson?: unknown;
};

export function taxCompliancePolicy(source: ComplianceSource): TaxCompliancePolicy {
  const compliance = jsonRecord(source.invoiceComplianceJson);
  const invoiceValidation = jsonRecord(compliance.invoiceValidation);
  const legacyRequiresEInvoicing = booleanValue(compliance.requiresEInvoicing);
  const required = booleanValue(invoiceValidation.required) ?? legacyRequiresEInvoicing ?? false;
  const mode = required ? invoiceValidationMode(invoiceValidation.mode) : 'NONE';

  return {
    jurisdictionCode: source.countryCode.toUpperCase(),
    taxLabel: source.taxLabel ?? null,
    requiresCustomerTaxIdentifier:
      booleanValue(compliance.requiresCustomerTaxIdentifier) ??
      booleanValue(compliance.requiresTaxIdentifier) ??
      false,
    invoiceValidation: {
      required,
      mode,
      provider: stringValue(invoiceValidation.provider),
    },
  };
}

export function initialInvoiceExternalValidationStatus(policy: TaxCompliancePolicy) {
  return policy.invoiceValidation.required
    ? ExternalValidationStatus.PENDING
    : ExternalValidationStatus.NOT_REQUIRED;
}

export function assertInvoiceComplianceAllowsPosting(
  policy: TaxCompliancePolicy,
  status: ExternalValidationStatus,
) {
  if (policy.invoiceValidation.mode !== 'BLOCKING') {
    return;
  }

  if (status !== ExternalValidationStatus.ACCEPTED) {
    throw new BadRequestException('Invoice requires accepted external validation before posting.');
  }
}

function invoiceValidationMode(value: unknown): InvoiceValidationMode {
  if (value === 'DEFERRED' || value === 'BLOCKING') {
    return value;
  }

  return 'BLOCKING';
}

function jsonRecord(value: unknown): Record<string, unknown> {
  if (!value || Array.isArray(value) || typeof value !== 'object') {
    return {};
  }

  return value as Record<string, unknown>;
}

function booleanValue(value: unknown) {
  return typeof value === 'boolean' ? value : undefined;
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : null;
}
