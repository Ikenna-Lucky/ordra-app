import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { ExportsModule } from '../exports/exports.module';
import { PaymentGatewaysModule } from '../payment-gateways/payment-gateways.module';
import { OperationsController } from './operations.controller';
import { OperationsService } from './operations.service';

@Module({
  imports: [AccessModule, AuthModule, DatabaseModule, ExportsModule, PaymentGatewaysModule],
  controllers: [OperationsController],
  providers: [OperationsService],
})
export class OperationsModule {}
