import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PaystackCheckoutService } from './paystack-checkout.service';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { PaystackWebhookService } from './paystack-webhook.service';
import { PlatformCheckoutGatewayService } from './platform-checkout-gateway.service';
import { StripeCheckoutService } from './stripe-checkout.service';
import { StripeWebhookController } from './stripe-webhook.controller';
import { StripeWebhookService } from './stripe-webhook.service';

@Module({
  imports: [DatabaseModule],
  controllers: [PaystackWebhookController, StripeWebhookController],
  providers: [
    PaystackCheckoutService,
    PaystackWebhookService,
    PlatformCheckoutGatewayService,
    StripeCheckoutService,
    StripeWebhookService,
  ],
  exports: [
    PaystackCheckoutService,
    PaystackWebhookService,
    PlatformCheckoutGatewayService,
    StripeCheckoutService,
    StripeWebhookService,
  ],
})
export class PaymentGatewaysModule {}
