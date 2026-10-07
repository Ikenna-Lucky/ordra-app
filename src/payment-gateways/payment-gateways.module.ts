import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { PaystackWebhookService } from './paystack-webhook.service';

@Module({
  imports: [DatabaseModule],
  controllers: [PaystackWebhookController],
  providers: [PaystackWebhookService],
  exports: [PaystackWebhookService],
})
export class PaymentGatewaysModule {}
