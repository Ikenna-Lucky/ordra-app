import { PrismaService } from '../database/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('keeps liveness probes from querying PostgreSQL', async () => {
    const query = jest.fn().mockResolvedValue([{ '?column?': 1 }]);
    const controller = new HealthController({ $queryRaw: query } as unknown as PrismaService);

    expect(controller.live()).toEqual({ status: 'ok', service: 'ordra-api' });
    expect(query).not.toHaveBeenCalled();

    await expect(controller.check()).resolves.toMatchObject({ status: 'ok' });
    expect(query).toHaveBeenCalledTimes(1);
  });
});
