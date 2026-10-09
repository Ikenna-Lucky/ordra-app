import { PlatformPaymentProvider } from '@prisma/client';

export type InitializePlatformCheckoutInput = {
  email: string;
  amountMinor: number;
  currencyCode: string;
  reference: string;
  marketCode?: string | null;
  enabledPaymentProviders?: string[];
  metadata: Record<string, unknown>;
};

export type PlatformCheckoutInitialization = {
  provider: PlatformPaymentProvider;
  authorizationUrl: string;
  accessCode: string;
  reference: string;
};

export type PlatformPaymentVerification = {
  provider: PlatformPaymentProvider;
  status: string;
  reference: string;
  amountMinor: number;
  currencyCode: string;
  paidAt: Date | null;
  gatewayResponse?: string;
};
