import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Prisma, User } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { PasswordService } from './password.service';

const LINK_MINUTES = 30;
const MAX_LINKS = 3;
const LIMIT_MINUTES = 15;
const RESET_SUBJECT = 'Reset your Ordra password';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

@Injectable()
export class PasswordResetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly passwords: PasswordService,
  ) {}

  async request(email: string) {
    if (
      this.config.get('ONBOARDING_EMAIL_PROVIDER') !== 'gmail' &&
      this.config.get('WORKSPACE_EMAIL_ENABLED') !== 'true'
    )
      throw new ServiceUnavailableException(
        'Password reset emails are not connected yet. Contact Ordra support.',
      );

    // Always take at least half a second, so the speed doesn't show whether the account exists.
    await Promise.all([this.sendLink(email), wait(500)]);
    return { message: 'If this account exists, we sent a link.' };
  }

  async reset(token: string, password: string) {
    const passwordHash = await this.passwords.hashPassword(password);

    return this.prisma.$transaction(async (tx) => {
      const tokenHash = hash(token);
      // Only one request can mark the link as used.
      const claimed = await tx.passwordReset.updateMany({
        where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1)
        throw new BadRequestException(
          'This link has expired or has already been used. Ask for a new one.',
        );

      const { userId } = await tx.passwordReset.findUniqueOrThrow({ where: { tokenHash } });
      const user = await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.recordChange(tx, user, 'PASSWORD_RESET', 'you were signed out on every device');

      return { message: 'Your password was changed. You can now sign in.' };
    });
  }

  async change(
    auth: { userId: string; sessionId: string },
    currentPassword: string,
    newPassword: string,
  ) {
    const { passwordHash: oldHash } = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
    });
    // Send 400, not 401. The website signs people out when it gets a 401.
    if (!oldHash || !(await this.passwords.verifyPassword(currentPassword, oldHash)))
      throw new BadRequestException('Your current password is not correct.');
    if (newPassword === currentPassword)
      throw new BadRequestException('Choose a password that is different from your current one.');
    const passwordHash = await this.passwords.hashPassword(newPassword);

    return this.prisma.$transaction(async (tx) => {
      // Save only if the password is still the one we just checked.
      const saved = await tx.user.updateMany({
        where: { id: auth.userId, passwordHash: oldHash },
        data: { passwordHash },
      });
      if (saved.count !== 1)
        throw new ConflictException('Your password was just changed somewhere else.');

      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId } });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: auth.sessionId } },
        data: { revokedAt: new Date() },
      });
      await this.cancelLinks(tx, user);
      await this.recordChange(tx, user, 'PASSWORD_CHANGED', 'your other devices were signed out');

      return { message: 'Your password was changed. Your other devices were signed out.' };
    });
  }

  private async recordChange(
    tx: Prisma.TransactionClient,
    user: User,
    action: string,
    whatHappened: string,
  ) {
    const memberships = await tx.membership.findMany({
      where: { userId: user.id, status: 'ACTIVE' },
    });
    await tx.auditEvent.createMany({
      data: memberships.map(({ tenantId }) => ({
        tenantId,
        userId: user.id,
        action,
        entityType: 'User',
        entityId: user.id,
      })),
    });
    await tx.onboardingEmail.create({
      data: {
        recipient: user.email,
        subject: 'Your Ordra password was changed',
        body: `Hello ${user.displayName},\n\nYour Ordra password was just changed, and ${whatHappened}.\n\nIf this wasn't you, reset your password now:\n${this.appUrl()}/forgot-password`,
      },
    });
  }

  // Stops older links from working, and clears any email not sent yet.
  private async cancelLinks(tx: Prisma.TransactionClient, user: User) {
    await tx.passwordReset.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    await tx.onboardingEmail.updateMany({
      where: {
        recipient: user.email,
        subject: RESET_SUBJECT,
        status: { in: ['PENDING', 'FAILED'] },
      },
      data: { status: 'SUPERSEDED', body: '' },
    });
  }

  private async sendLink(email: string) {
    await this.prisma.$transaction(async (tx) => {
      // Lock the user, so requests made together are counted one by one.
      await tx.$queryRaw`SELECT id FROM "User" WHERE email = ${email} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { email } });
      // Someone without a password must use their invitation instead.
      if (!user?.passwordHash) return;

      const recentLinks = await tx.passwordReset.count({
        where: { userId: user.id, createdAt: { gt: minutesFromNow(-LIMIT_MINUTES) } },
      });
      if (recentLinks >= MAX_LINKS) return;

      // Only the newest link works.
      await this.cancelLinks(tx, user);

      const token = randomBytes(32).toString('hex');
      await tx.passwordReset.create({
        data: {
          userId: user.id,
          tokenHash: hash(token),
          expiresAt: minutesFromNow(LINK_MINUTES),
        },
      });
      await tx.onboardingEmail.create({
        data: {
          recipient: user.email,
          subject: RESET_SUBJECT,
          body: `Hello ${user.displayName},\n\nUse this link to choose a new password. It works once, for ${LINK_MINUTES} minutes:\n${this.appUrl()}/reset-password#token=${token}\n\nIf you did not ask for this, you can ignore this email. Your password has not changed.`,
        },
      });
    });
  }

  private appUrl() {
    return this.config.getOrThrow<string>('PUBLIC_APP_URL');
  }
}
