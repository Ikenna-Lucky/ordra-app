import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PaystackCheckoutService } from './paystack-checkout.service';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { PaystackWebhookService } from './paystack-webhook.service';

@Module({
  imports: [DatabaseModule],
  controllers: [PaystackWebhookController],
  providers: [PaystackCheckoutService, PaystackWebhookService],
  exports: [PaystackCheckoutService, PaystackWebhookService],
})
export class PaymentGatewaysModule {}
