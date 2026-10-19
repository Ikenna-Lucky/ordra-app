import { Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';
import { idempotencyInterceptorProvider } from './idempotency.interceptor';

@Module({
  providers: [IdempotencyService, idempotencyInterceptorProvider],
  exports: [IdempotencyService],
})
export class IdempotencyModule {}
