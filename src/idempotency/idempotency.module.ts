import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AccessModule } from '../access/access.module';
import { IdempotencyController } from './idempotency.controller';
import { IdempotencyService } from './idempotency.service';
import { idempotencyInterceptorProvider } from './idempotency.interceptor';

@Module({
  imports: [AccessModule, AuthModule],
  controllers: [IdempotencyController],
  providers: [IdempotencyService, idempotencyInterceptorProvider],
  exports: [IdempotencyService],
})
export class IdempotencyModule {}
