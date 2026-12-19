import { EndpointPolicy } from '../access/route-policy.guard';
import { Body, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { PaystackWebhookService } from './paystack-webhook.service';

type RawBodyRequest = Request & {
  rawBody?: Buffer;
};

@Controller('payment-webhooks/paystack')
@EndpointPolicy('webhook-signature')
export class PaystackWebhookController {
  constructor(private readonly paystackWebhooks: PaystackWebhookService) {}

  @Post()
  @HttpCode(202)
  handleWebhook(
    @Req() request: RawBodyRequest,
    @Headers('x-paystack-signature') signature: string | undefined,
    @Body() payload: unknown,
  ) {
    return this.paystackWebhooks.handleWebhook({
      payload,
      rawBody: request.rawBody,
      signature,
    });
  }
}
