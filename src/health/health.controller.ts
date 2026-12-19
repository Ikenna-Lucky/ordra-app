import { EndpointPolicy } from '../access/route-policy.guard';
import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

@Controller('health')
@EndpointPolicy('public')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('live')
  live() {
    return {
      status: 'ok',
      service: 'ordra-api',
    };
  }

  @Get()
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;

    return {
      status: 'ok',
      service: 'ordra-api',
      checkedAt: new Date().toISOString(),
    };
  }
}
