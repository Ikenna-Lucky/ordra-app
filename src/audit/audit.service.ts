import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { paginatedResponse, paginationFromQuery } from '../common/pagination';
import { TenantContext } from '../tenancy/tenancy.service';
import { ListAuditEventsQueryDto } from './dto/list-audit-events-query.dto';

export type AuditEventInput = {
  action: string;
  entityType: string;
  entityId?: string;
  metadata?: Prisma.InputJsonObject;
};

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async listEvents(context: TenantContext, query: ListAuditEventsQueryDto) {
    const where: Prisma.AuditEventWhereInput = {
      tenantId: context.tenantId,
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
    };
    const pagination = paginationFromQuery(query);
    const [events, total] = await this.prisma.$transaction([
      this.prisma.auditEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
        select: {
          id: true,
          userId: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
          user: { select: { displayName: true, email: true } },
        },
      }),
      this.prisma.auditEvent.count({ where }),
    ]);

    return paginatedResponse(
      events.map((event) => ({
        id: event.id,
        userId: event.userId,
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId,
        createdAt: event.createdAt,
        actor: event.user
          ? { displayName: event.user.displayName, email: event.user.email }
          : null,
      })),
      pagination,
      total,
    );
  }

  async record(context: TenantContext, input: AuditEventInput) {
    return this.prisma.auditEvent.create({
      data: {
        tenantId: context.tenantId,
        userId: context.userId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        metadata: input.metadata ?? {},
      },
    });
  }
}
