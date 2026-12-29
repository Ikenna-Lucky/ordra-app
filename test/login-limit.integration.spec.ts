import { ExecutionContext } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import { AccessRequestThrottleGuard } from '../src/access-requests/access-request-throttle.guard';
import { ChangePasswordThrottleGuard } from '../src/auth/change-password-throttle.guard';
import { LoginThrottleGuard } from '../src/auth/login-throttle.guard';
import { PrismaService } from '../src/database/prisma.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;
const secret = 'test-only-gateway-secret-at-least-32-chars';
const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;

run('Limits for each visitor (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let websiteIp: string;
  const oldSecret = process.env.GATEWAY_SECRET;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
  });
  beforeEach(() => {
    process.env.GATEWAY_SECRET = secret;
    websiteIp = randomIp();
  });
  afterAll(async () => {
    if (oldSecret === undefined) delete process.env.GATEWAY_SECRET;
    else process.env.GATEWAY_SECRET = oldSecret;
    await prisma?.$disconnect();
  });

  // Every request reaches the backend from the website, like in production.
  function requestFrom(visitorIp: string, sentSecret = secret) {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          ip: websiteIp,
          path: '/api/auth/login',
          headers: { 'x-ordra-visitor-ip': visitorIp, 'x-ordra-gateway-secret': sentSecret },
          body: { tenantSlug: 'qa', email: `${randomUUID()}@limit.test` },
        }),
        getResponse: () => ({ setHeader: jest.fn() }),
      }),
    } as unknown as ExecutionContext;
  }

  it('blocks a visitor after 100 logins without blocking anyone else', async () => {
    const guard = new LoginThrottleGuard(prisma as PrismaService);
    const visitor = randomIp();
    for (let i = 0; i < 100; i++) await guard.canActivate(requestFrom(visitor));

    await expect(guard.canActivate(requestFrom(visitor))).rejects.toMatchObject({ status: 429 });
    await expect(guard.canActivate(requestFrom(randomIp()))).resolves.toBe(true);
  });

  it('blocks a visitor after 10 access requests without blocking anyone else', async () => {
    const guard = new AccessRequestThrottleGuard(prisma as PrismaService);
    const visitor = randomIp();
    for (let i = 0; i < 10; i++) await guard.canActivate(requestFrom(visitor));

    await expect(guard.canActivate(requestFrom(visitor))).rejects.toMatchObject({ status: 429 });
    await expect(guard.canActivate(requestFrom(randomIp()))).resolves.toBe(true);
  });

  it('blocks a person after 10 password changes without blocking anyone else', async () => {
    const guard = new ChangePasswordThrottleGuard(prisma as PrismaService);
    const signedIn = (userId: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ ip: websiteIp, headers: {}, auth: { userId } }),
          getResponse: () => ({ setHeader: jest.fn() }),
        }),
      }) as unknown as ExecutionContext;
    const person = randomUUID();
    for (let i = 0; i < 10; i++) await guard.canActivate(signedIn(person));

    await expect(guard.canActivate(signedIn(person))).rejects.toMatchObject({ status: 429 });
    await expect(guard.canActivate(signedIn(randomUUID()))).resolves.toBe(true);
  });

  it('ignores a visitor address sent with the wrong secret', async () => {
    const guard = new AccessRequestThrottleGuard(prisma as PrismaService);
    for (let i = 0; i < 10; i++) await guard.canActivate(requestFrom(randomIp(), 'wrong'));

    await expect(guard.canActivate(requestFrom(randomIp(), 'wrong'))).rejects.toMatchObject({
      status: 429,
    });
  });
});
