import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BackgroundJobType, EmailDispatchStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { RequestEmailDispatchDto } from './dto/request-email-dispatch.dto';

@Injectable()
export class EmailDispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  listEmailDispatches(context: TenantContext) {
    return this.prisma.emailDispatch.findMany({
      where: { tenantId: context.tenantId },
      include: this.emailDispatchInclude(),
      orderBy: { createdAt: 'desc' },
    });
  }

  async getEmailDispatch(context: TenantContext, emailDispatchId: string) {
    const dispatch = await this.prisma.emailDispatch.findFirst({
      where: {
        id: emailDispatchId,
        tenantId: context.tenantId,
      },
      include: this.emailDispatchInclude(),
    });

    if (!dispatch) {
      throw new NotFoundException('Email dispatch not found for this tenant.');
    }

    return dispatch;
  }

  async requestEmailDispatch(context: TenantContext, dto: RequestEmailDispatchDto) {
    if (this.config.get('WORKSPACE_EMAIL_ENABLED') !== 'true')
      throw new ServiceUnavailableException(
        'Email delivery is not connected yet. Contact Ordra support to finish setup.',
      );
    const recipientEmail = dto.recipientEmail.trim().toLowerCase();
    const subject = dto.subject.trim();
    const bodyText = dto.bodyText?.trim();
    const bodyHtml = dto.bodyHtml?.trim();

    if ([recipientEmail, subject].some((value) => /[\r\n]/.test(value))) {
      throw new BadRequestException('Enter an email address and subject on a single line.');
    }

    if (subject.length === 0) {
      throw new BadRequestException('Email subject is required.');
    }

    if (!bodyText && !bodyHtml) {
      throw new BadRequestException('Email body text or HTML is required.');
    }

    return this.prisma.$transaction(async (tx) => {
      // Provider delivery happens in workers; API requests only create retryable dispatch intent.
      const backgroundJob = await tx.backgroundJob.create({
        data: {
          tenantId: context.tenantId,
          jobType: BackgroundJobType.EMAIL,
          createdByUserId: context.userId,
          payloadJson: {
            recipientEmail,
            subject,
            entityType: dto.entityType,
            entityId: dto.entityId,
          },
        },
      });

      const dispatch = await tx.emailDispatch.create({
        data: {
          tenantId: context.tenantId,
          recipientEmail,
          subject,
          bodyText,
          bodyHtml,
          status: EmailDispatchStatus.QUEUED,
          entityType: dto.entityType,
          entityId: dto.entityId,
          jobId: backgroundJob.id,
          requestedByUserId: context.userId,
        },
        include: this.emailDispatchInclude(),
      });

      await tx.auditEvent.create({
        data: {
          tenantId: context.tenantId,
          userId: context.userId,
          action: 'EMAIL_DISPATCH_REQUESTED',
          entityType: 'EmailDispatch',
          entityId: dispatch.id,
          metadata: {
            recipientEmail: dispatch.recipientEmail,
            subject: dispatch.subject,
            linkedEntityType: dispatch.entityType,
            linkedEntityId: dispatch.entityId,
            backgroundJobId: backgroundJob.id,
          },
        },
      });

      return dispatch;
    });
  }

  private emailDispatchInclude() {
    return {
      job: true,
      requestedByUser: { select: { id: true, email: true, displayName: true } },
    };
  }
}
