import { EndpointPolicy } from '../access/route-policy.guard';
import { Body, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { StripeWebhookService } from './stripe-webhook.service';

type RawBodyRequest = Request & {
  rawBody?: Buffer;
};

@Controller('payment-webhooks/stripe')
@EndpointPolicy('webhook-signature')
export class StripeWebhookController {
  constructor(private readonly stripeWebhooks: StripeWebhookService) {}

  @Post()
  @HttpCode(202)
  handleWebhook(
    @Req() request: RawBodyRequest,
    @Headers('stripe-signature') signature: string | undefined,
    @Body() payload: unknown,
  ) {
    return this.stripeWebhooks.handleWebhook({
      payload,
      rawBody: request.rawBody,
      signature,
    });
  }
}
