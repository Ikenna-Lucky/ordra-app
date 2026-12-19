import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { PasswordService } from '../auth/password.service';
import { TenantsService } from '../tenants/tenants.service';
import {
  CreateAccessRequestDto,
  ApproveAccessRequestDto,
  AcceptInvitationDto,
} from './access-request.dto';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
@Injectable()
export class AccessRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly tenants: TenantsService,
    private readonly passwords: PasswordService,
  ) {}
  async create(dto: CreateAccessRequestDto) {
    try {
      await this.prisma.$transaction(async (tx) => {
        const request = await tx.accessRequest.create({ data: dto });
        const inbox = this.config.get<string>('ACCESS_REQUEST_REVIEW_EMAIL');
        if (inbox)
          await tx.onboardingEmail.create({
            data: {
              recipient: inbox,
              subject: 'New Ordra access request',
              body: `Request: ${request.id}\nCompany: ${dto.company}\nOwner: ${dto.ownerName ?? 'Not provided'}\nEmail: ${dto.email}\nMarket: ${dto.market}\nLocations: ${dto.locations}\nReview this request using the protected platform access-request API.`,
            },
          });
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'))
        throw error;
    }
    // Same response for repeat requests; never disclose account or application status.
    return {
      message:
        'Your request has been received. We�ll email you after reviewing your business details.',
    };
  }
  list() {
    return this.prisma.accessRequest.findMany({
      select: {
        id: true,
        company: true,
        ownerName: true,
        email: true,
        market: true,
        locations: true,
        stockSetup: true,
        firstWorkflow: true,
        status: true,
        tenantId: true,
        createdAt: true,
        reviewedAt: true,
        acceptedAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
  async approve(id: string, dto: ApproveAccessRequestDto, operatorId: string) {
    const request = await this.prisma.accessRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Access request not found.');
    if (request.status !== 'PENDING')
      throw new ConflictException('This request has already been reviewed.');
    if (request.market !== 'US' || dto.countryCode !== 'US')
      throw new BadRequestException(
        'Only United States USD workspaces are currently supported. Keep this request pending until its operating market is supported.',
      );
    const origin = this.config.getOrThrow<string>('PUBLIC_APP_URL');
    const token = randomBytes(32).toString('hex');
    const link = `${origin}/accept-invitation#token=${token}`;
    // The random password is never exposed; the owner must accept the invitation.
    const result = await this.tenants.provisionTenant(
      {
        tenantName: request.company,
        tenantSlug: dto.tenantSlug,
        adminEmail: request.email,
        adminDisplayName: dto.ownerName,
        adminPassword: randomBytes(48).toString('hex'),
        countryCode: dto.countryCode,
        baseCurrency: 'USD',
      },
      async (tx, provisioned) => {
        const updated = await tx.accessRequest.updateMany({
          where: { id, status: 'PENDING' },
          data: {
            status: 'APPROVED',
            tenantId: provisioned.tenantId,
            ownerUserId: provisioned.userId,
            reviewedAt: new Date(),
            reviewedBy: operatorId,
            invitationHash: hash(token),
            invitationExpiresAt: new Date(Date.now() + 48 * 3600000),
          },
        });
        if (updated.count !== 1)
          throw new ConflictException('This request has already been reviewed.');
        await tx.user.update({ where: { id: provisioned.userId }, data: { passwordHash: null } });
        await tx.onboardingEmail.create({
          data: {
            recipient: request.email,
            subject: 'Your Ordra workspace is ready',
            body: `Hello ${dto.ownerName},\n\nYour Ordra workspace has been approved. Choose your password using this invitation, valid for 48 hours:\n${link}\n\nWorkspace: ${dto.tenantSlug}\nSign-in email: ${request.email}\n\nIf you did not request access, you can ignore this email.`,
          },
        });
        await tx.platformAuditEvent.create({
          data: {
            operatorId,
            action: 'ACCESS_REQUEST_APPROVED',
            entityType: 'AccessRequest',
            entityId: id,
            metadata: { tenantId: provisioned.tenantId },
          },
        });
      },
    );
    return { id, status: 'APPROVED', tenantId: result.tenant.id, emailStatus: 'QUEUED' };
  }
  async reject(id: string, operatorId: string) {
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.accessRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'REJECTED', reviewedAt: new Date(), reviewedBy: operatorId },
      });
      if (!updated.count)
        throw new ConflictException('This request is unavailable or already reviewed.');
      await tx.platformAuditEvent.create({
        data: {
          operatorId,
          action: 'ACCESS_REQUEST_REJECTED',
          entityType: 'AccessRequest',
          entityId: id,
        },
      });
    });
    return { status: 'REJECTED' };
  }
  deliveryStatus() {
    return this.prisma.onboardingEmail.findMany({
      select: {
        id: true,
        recipient: true,
        subject: true,
        status: true,
        attempts: true,
        sentAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
  async resendInvitation(id: string, operatorId: string) {
    const token = randomBytes(32).toString('hex');
    const origin = this.config.getOrThrow<string>('PUBLIC_APP_URL');
    await this.prisma.$transaction(async (tx) => {
      const request = await tx.accessRequest.findUnique({ where: { id } });
      if (!request?.tenantId || request.status !== 'APPROVED' || request.acceptedAt)
        throw new BadRequestException('Only an approved, unaccepted invitation can be resent.');
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: request.tenantId },
        select: { slug: true },
      });
      const updated = await tx.accessRequest.updateMany({
        where: { id, acceptedAt: null, updatedAt: request.updatedAt },
        data: {
          invitationHash: hash(token),
          invitationExpiresAt: new Date(Date.now() + 48 * 3600000),
        },
      });
      if (updated.count !== 1)
        throw new ConflictException('This invitation changed. Refresh before trying again.');
      await tx.onboardingEmail.updateMany({
        where: {
          recipient: request.email,
          subject: 'Your Ordra workspace is ready',
          status: { in: ['PENDING', 'FAILED'] },
        },
        data: { status: 'SUPERSEDED', body: '' },
      });
      await tx.onboardingEmail.create({
        data: {
          recipient: request.email,
          subject: 'Your Ordra workspace is ready',
          body: `Your new Ordra invitation is valid for 48 hours:\n${origin}/accept-invitation#token=${token}\n\nWorkspace: ${tenant.slug}\nSign-in email: ${request.email}\nPrevious invitation links no longer work.`,
        },
      });
      await tx.platformAuditEvent.create({
        data: {
          operatorId,
          action: 'OWNER_INVITATION_RESENT',
          entityType: 'AccessRequest',
          entityId: id,
        },
      });
    });
    return { emailStatus: 'QUEUED' };
  }

  async accept(dto: AcceptInvitationDto) {
    const passwordHash = await this.passwords.hashPassword(dto.password);
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.accessRequest.findUnique({
        where: { invitationHash: hash(dto.token) },
      });
      if (
        !request?.ownerUserId ||
        request.acceptedAt ||
        !request.invitationExpiresAt ||
        request.invitationExpiresAt <= new Date()
      )
        throw new BadRequestException(
          'This invitation has expired or has already been used. Ask the Ordra team for a new invitation.',
        );
      const claim = await tx.accessRequest.updateMany({
        where: { id: request.id, acceptedAt: null, invitationExpiresAt: { gt: new Date() } },
        data: { acceptedAt: new Date(), invitationHash: null },
      });
      if (claim.count !== 1)
        throw new BadRequestException('This invitation has already been used.');
      await tx.user.update({ where: { id: request.ownerUserId }, data: { passwordHash } });
      await tx.auditEvent.create({
        data: {
          tenantId: request.tenantId!,
          userId: request.ownerUserId,
          action: 'OWNER_INVITATION_ACCEPTED',
          entityType: 'AccessRequest',
          entityId: request.id,
        },
      });
      return { message: 'Your password is ready. You can now sign in to your workspace.' };
    });
  }
}
