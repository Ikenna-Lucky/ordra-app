import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Request, Response } from 'express';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class LoginThrottleGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const body = request.body as Record<string, unknown> | undefined;
    const platform = request.path.toLowerCase().includes('/platform/');
    const realm = platform ? 'platform' : 'tenant';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const tenant =
      !platform && typeof body?.tenantSlug === 'string' ? body.tenantSlug.trim().toLowerCase() : '';
    // Express only accepts forwarded addresses from the explicitly trusted proxies.
    const buckets = [
      { identity: ['ip', request.ip ?? request.socket.remoteAddress ?? 'unknown'], limit: 100 },
      ...(email ? [{ identity: ['account', realm, tenant, email], limit: 10 }] : []),
    ];
    const results = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM "LoginThrottle" WHERE "key" IN
        (SELECT "key" FROM "LoginThrottle" WHERE "expiresAt" < CURRENT_TIMESTAMP LIMIT 100)`;
      const consumed: Array<{ attempts: number; expiresAt: Date; limit: number }> = [];
      for (const bucket of buckets) {
        const key = createHash('sha256').update(JSON.stringify(bucket.identity)).digest('hex');
        const [result] = await tx.$queryRaw<Array<{ attempts: number; expiresAt: Date }>>`
          INSERT INTO "LoginThrottle" ("key", "attempts", "expiresAt")
          VALUES (${key}, 1, CURRENT_TIMESTAMP + INTERVAL '15 minutes')
          ON CONFLICT ("key") DO UPDATE SET
            "attempts" = CASE WHEN "LoginThrottle"."expiresAt" <= CURRENT_TIMESTAMP THEN 1
              ELSE LEAST("LoginThrottle"."attempts" + 1, 1000000) END,
            "expiresAt" = CASE WHEN "LoginThrottle"."expiresAt" <= CURRENT_TIMESTAMP
              THEN CURRENT_TIMESTAMP + INTERVAL '15 minutes' ELSE "LoginThrottle"."expiresAt" END
          RETURNING "attempts", "expiresAt"`;
        consumed.push({ ...result, limit: bucket.limit });
        if (result.attempts > bucket.limit) break;
      }
      return consumed;
    });
    const blocked = results.filter((bucket) => bucket.attempts > bucket.limit);
    if (blocked.length) {
      const retryAfter = Math.max(
        1,
        ...blocked.map((bucket) => Math.ceil((bucket.expiresAt.getTime() - Date.now()) / 1000)),
      );
      response.setHeader('Retry-After', retryAfter);
      throw new HttpException('Too many login attempts. Try again later.', 429);
    }
    return true;
  }
}
