import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { assertAllLocations } from '../tenancy/location-access';
import { TenantContext } from '../tenancy/tenancy.service';

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async inspectRequest(context: TenantContext, key: string) {
    assertAllLocations(context);
    if (!/^[a-zA-Z0-9-]{16,100}$/.test(key)) throw new BadRequestException('Invalid request key.');
    const receipt = await this.prisma.idempotencyKey.findUnique({
      where: { tenantId_key: { tenantId: context.tenantId, key } },
      select: {
        key: true,
        status: true,
        actorId: true,
        requestMethod: true,
        requestPath: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!receipt) throw new NotFoundException('Request not found for this tenant.');
    return {
      ...receipt,
      outcome: receipt.status === 'COMPLETED' ? 'RESPONSE_SAVED' : 'UNCONFIRMED',
      guidance:
        receipt.status === 'COMPLETED'
          ? 'The original actor can retry the unchanged request with this key to retrieve its saved response.'
          : 'Do not replace or reset this key. Verify the source document, stock movements, journal and audit history using the posting recovery runbook.',
    };
  }
}
