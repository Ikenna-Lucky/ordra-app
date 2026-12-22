import { Module } from '@nestjs/common';
import { GmailDeliveryService } from '../access-requests/gmail-delivery.service';
@Module({ providers: [GmailDeliveryService], exports: [GmailDeliveryService] })
export class GmailModule {}
