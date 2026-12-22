import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
@Injectable()
export class GmailDeliveryService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private readonly logger = new Logger(GmailDeliveryService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}
  onModuleInit() {
    if (
      this.config.get('ONBOARDING_EMAIL_PROVIDER') !== 'gmail' &&
      this.config.get('WORKSPACE_EMAIL_ENABLED') !== 'true'
    )
      return;
    this.timer = setInterval(() => void this.deliverPending(), 15000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async send(recipient: string, subject: string, body: string, html?: string) {
    const sender = this.config.getOrThrow<string>('GMAIL_SENDER_EMAIL');
    if ([sender, recipient, subject].some((value) => /[\r\n]/.test(value)))
      throw new Error('Invalid mail header');
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({
        client_id: this.config.getOrThrow<string>('GMAIL_CLIENT_ID'),
        client_secret: this.config.getOrThrow<string>('GMAIL_CLIENT_SECRET'),
        refresh_token: this.config.getOrThrow<string>('GMAIL_REFRESH_TOKEN'),
        grant_type: 'refresh_token',
      }),
    });
    if (!tokenResponse.ok) throw new Error('Gmail authorization failed');
    const token = (await tokenResponse.json()) as { access_token?: string };
    if (!token.access_token) throw new Error('Gmail access token missing');
    const raw = Buffer.from(
      `From: ${sender}\r\nTo: ${recipient}\r\nSubject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=\r\nMIME-Version: 1.0\r\nContent-Type: ${html ? 'text/html' : 'text/plain'}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${
        Buffer.from(html ?? body)
          .toString('base64')
          .match(/.{1,76}/g)
          ?.join('\r\n') ?? ''
      }`,
    ).toString('base64url');
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Gmail delivery failed');
    const result = (await response.json()) as { id?: string };
    if (!result.id) throw new Error('Gmail message ID missing');
    return result.id;
  }
  async deliverPending() {
    if (this.running) return;
    this.running = true;
    try {
      await this.prisma.onboardingEmail.updateMany({
        where: { status: 'SENDING', lockedAt: { lt: new Date(Date.now() - 300000) } },
        data: { status: 'PENDING' },
      });
      const messages = await this.prisma.onboardingEmail.findMany({
        where: { status: 'PENDING', availableAt: { lte: new Date() }, attempts: { lt: 6 } },
        orderBy: { createdAt: 'asc' },
        take: 5,
      });
      for (const message of messages) {
        const claim = await this.prisma.onboardingEmail.updateMany({
          where: { id: message.id, status: 'PENDING' },
          data: { status: 'SENDING', lockedAt: new Date(), attempts: { increment: 1 } },
        });
        if (!claim.count) continue;
        try {
          const id = await this.send(message.recipient, message.subject, message.body);
          await this.prisma.onboardingEmail.update({
            where: { id: message.id },
            data: {
              status: 'SENT',
              sentAt: new Date(),
              providerMessageId: id,
              body: '',
              lockedAt: null,
            },
          });
        } catch {
          await this.prisma.onboardingEmail.update({
            where: { id: message.id },
            data: {
              status: message.attempts >= 5 ? 'FAILED' : 'PENDING',
              availableAt: new Date(Date.now() + 60000 * 2 ** message.attempts),
              lockedAt: null,
            },
          });
          this.logger.warn('An onboarding email needs delivery retry.');
        }
      }
    } catch {
      this.logger.warn('Onboarding email queue is temporarily unavailable.');
    } finally {
      this.running = false;
    }
  }
}
