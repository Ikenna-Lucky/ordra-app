import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  InternalServerErrorException,
  NestInterceptor,
} from '@nestjs/common';
import { APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { from, lastValueFrom } from 'rxjs';
import { AuthenticatedRequest } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { REQUIRE_IDEMPOTENCY } from './require-idempotency.decorator';

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector = new Reflector(),
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const key = request.headers['idempotency-key'];
    const required = this.reflector.getAllAndOverride<boolean>(REQUIRE_IDEMPOTENCY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required && !key) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'An Idempotency-Key header is required for this action.',
      });
    }
    if (
      !request.auth ||
      !['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method) ||
      (!required && !/^\/api\/(sales|purchasing|inventory|finance)(\/|$)/.test(request.path)) ||
      !key
    )
      return next.handle();
    if (typeof key !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(key)) {
      throw new BadRequestException('Invalid idempotency key.');
    }
    return from(this.execute(request, key, next, required === true));
  }

  private async execute(
    request: AuthenticatedRequest,
    key: string,
    next: CallHandler,
    required: boolean,
  ) {
    const tenantId = request.auth!.tenantId;
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          actor: request.auth!.userId,
          locationAccess: request.auth!.locationAccess
            ? {
                allLocations: request.auth!.locationAccess.allLocations,
                branchIds: [...request.auth!.locationAccess.branchIds].sort(),
                warehouseIds: [...request.auth!.locationAccess.warehouseIds].sort(),
              }
            : undefined,
          method: request.method,
          url: request.originalUrl,
          body: request.body as unknown,
        }),
      )
      .digest('hex');
    try {
      await this.prisma.idempotencyKey.create({
        data: {
          tenantId,
          key,
          requestHash,
          actorId: request.auth!.userId,
          requestMethod: request.method,
          requestPath: request.path,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
        throw error;
      const existing = await this.prisma.idempotencyKey.findUniqueOrThrow({
        where: { tenantId_key: { tenantId, key } },
      });
      if (existing.requestHash !== requestHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_MISMATCH',
          message:
            'This request key belongs to a different action. Do not change an unresolved request.',
        });
      }
      if (existing.status === 'COMPLETED') return existing.responseBody;
      throw new ConflictException({
        code: 'OUTCOME_UNCONFIRMED',
        message: `Request ${key} is still processing or its outcome needs verification. Do not submit a replacement. Contact your administrator if this persists.`,
      });
    }
    const postingRequest = { key, requestHash, completed: false };
    request.auth!.postingRequest = postingRequest;
    const result: unknown = await lastValueFrom(next.handle());
    if (postingRequest.completed) return result;
    if (required) {
      throw new InternalServerErrorException('The posting did not complete its request receipt.');
    }
    // Optional legacy mutations may not have a business transaction to attach to.
    // Keep unresolved receipts blocked if saving their response fails.
    const responseBody = JSON.parse(JSON.stringify(result ?? null)) as Prisma.InputJsonValue;
    await this.prisma.idempotencyKey.update({
      where: { tenantId_key: { tenantId, key } },
      data: { status: 'COMPLETED', responseBody: responseBody ?? Prisma.JsonNull },
    });
    return result;
  }
}

export const idempotencyInterceptorProvider = {
  provide: APP_INTERCEPTOR,
  useClass: IdempotencyInterceptor,
};
