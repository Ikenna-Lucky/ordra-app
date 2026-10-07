import { SetMetadata } from '@nestjs/common';

export const ALLOW_SUBSCRIPTION_PAYMENT_ACTION_KEY = 'ordra:allow-subscription-payment-action';

export const AllowSubscriptionPaymentAction = () =>
  SetMetadata(ALLOW_SUBSCRIPTION_PAYMENT_ACTION_KEY, true);
