import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async reserveKey(context: TenantContext, key: string, requestHash: string) {
    try {
      return await this.prisma.idempotencyKey.create({
        data: {
          tenantId: context.tenantId,
          key,
          requestHash,
          status: 'IN_PROGRESS',
        },
      });
    } catch {
      throw new ConflictException(
        'This request is already being processed or was already handled.',
      );
    }
  }
}
