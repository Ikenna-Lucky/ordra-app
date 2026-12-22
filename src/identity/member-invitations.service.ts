import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { PasswordService } from '../auth/password.service';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const invalidInvitation = () =>
  new BadRequestException(
    'This invitation is unavailable or has expired. Ask your workspace administrator for a new invitation.',
  );

@Injectable()
export class MemberInvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly passwords: PasswordService,
  ) {}

  async enqueue(tx: Prisma.TransactionClient, membershipId: string) {
    if (
      this.config.get('ONBOARDING_EMAIL_PROVIDER') !== 'gmail' &&
      this.config.get('WORKSPACE_EMAIL_ENABLED') !== 'true'
    )
      throw new ServiceUnavailableException(
        'Invitation emails are not connected yet. Contact Ordra support to finish setup.',
      );
    const member = await tx.membership.findUniqueOrThrow({
      where: { id: membershipId },
      include: { user: true, tenant: true },
    });
    if (member.status !== 'INVITED' || member.tenant.status !== 'ACTIVE') throw invalidInvitation();
    const token = randomBytes(32).toString('hex');
    await tx.membership.update({
      where: { id: member.id },
      data: {
        invitationHash: digest(token),
        invitationExpiresAt: new Date(Date.now() + 48 * 3600000),
      },
    });
    const link = `${this.config.getOrThrow<string>('PUBLIC_APP_URL')}/accept-invitation#kind=member&token=${token}`;
    await tx.onboardingEmail.create({
      data: {
        recipient: member.user.email,
        subject: `Join ${member.tenant.name} on Ordra`,
        body: `Hello ${member.user.displayName},\n\nYou have been invited to ${member.tenant.name}. Accept within 48 hours:\n${link}\n\nWorkspace: ${member.tenant.slug}\nSign-in email: ${member.user.email}\n\nAlready use Ordra? Use your existing password. Otherwise, choose a new password. Only the latest invitation link will work. If you did not expect this invitation, you can ignore it.`,
      },
    });
  }

  async inspect(token: string) {
    const member = await this.prisma.membership.findFirst({
      where: {
        invitationHash: digest(token),
        status: 'INVITED',
        invitationExpiresAt: { gt: new Date() },
        tenant: { status: 'ACTIVE' },
      },
      include: { user: true, tenant: true },
    });
    if (!member) throw invalidInvitation();
    return {
      workspace: member.tenant.name,
      tenantSlug: member.tenant.slug,
      existingAccount: Boolean(member.user.passwordHash),
    };
  }

  async accept(token: string, password: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const member = await tx.membership.findFirst({
          where: {
            invitationHash: digest(token),
            status: 'INVITED',
            invitationExpiresAt: { gt: new Date() },
            tenant: { status: 'ACTIVE' },
          },
          include: { user: true, tenant: true },
        });
        if (!member) throw invalidInvitation();
        // A user may accept invitations to two workspaces concurrently. Lock the shared identity before checking credentials.
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${member.userId} FOR UPDATE`;
        const user = await tx.user.findUniqueOrThrow({ where: { id: member.userId } });
        if (user.passwordHash) {
          if (!(await this.passwords.verifyPassword(password, user.passwordHash)))
            throw new BadRequestException(
              'Enter your existing Ordra password to join this workspace.',
            );
        } else {
          if (password.length < 12 || password.length > 128)
            throw new BadRequestException('Choose a password between 12 and 128 characters.');
          await tx.user.update({
            where: { id: user.id },
            data: { passwordHash: await this.passwords.hashPassword(password) },
          });
        }
        const accepted = await tx.membership.updateMany({
          where: {
            id: member.id,
            invitationHash: digest(token),
            status: 'INVITED',
            invitationExpiresAt: { gt: new Date() },
            tenant: { status: 'ACTIVE' },
          },
          data: { status: 'ACTIVE', invitationHash: null, invitationExpiresAt: null },
        });
        if (accepted.count !== 1) throw invalidInvitation();
        await tx.auditEvent.create({
          data: {
            tenantId: member.tenantId,
            userId: user.id,
            action: 'MEMBER_INVITATION_ACCEPTED',
            entityType: 'Membership',
            entityId: member.id,
          },
        });
        return {
          message: 'Your invitation is accepted. You can now sign in.',
          tenantSlug: member.tenant.slug,
        };
      },
      { timeout: 15000 },
    );
  }
}
