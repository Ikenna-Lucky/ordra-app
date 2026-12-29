import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Request, Response } from 'express';
import { visitorIp } from '../common/visitor-ip';
import { PrismaService } from '../database/prisma.service';
@Injectable()
export class AccessRequestThrottleGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const key = createHash('sha256').update(this.who(req)).digest('hex');
    const [bucket] = await this.prisma.$queryRaw<Array<{ attempts: number; expiresAt: Date }>>`
      INSERT INTO "LoginThrottle" ("key", "attempts", "expiresAt") VALUES (${key}, 1, CURRENT_TIMESTAMP + INTERVAL '15 minutes')
      ON CONFLICT ("key") DO UPDATE SET "attempts" = CASE WHEN "LoginThrottle"."expiresAt" <= CURRENT_TIMESTAMP THEN 1 ELSE LEAST("LoginThrottle"."attempts" + 1, 1000000) END,
      "expiresAt" = CASE WHEN "LoginThrottle"."expiresAt" <= CURRENT_TIMESTAMP THEN CURRENT_TIMESTAMP + INTERVAL '15 minutes' ELSE "LoginThrottle"."expiresAt" END RETURNING "attempts", "expiresAt"`;
    if (bucket.attempts > 10) {
      res.setHeader(
        'Retry-After',
        Math.max(1, Math.ceil((bucket.expiresAt.getTime() - Date.now()) / 1000)),
      );
      throw new HttpException(
        'Too many requests. Please wait a few minutes before trying again.',
        429,
      );
    }
    return true;
  }
  protected who(request: Request) {
    return `onboarding:${visitorIp(request)}`;
  }
}
