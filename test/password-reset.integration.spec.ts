import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { PasswordService } from '../src/auth/password.service';
import { SessionTokenService } from '../src/auth/session-token.service';
import { PrismaService } from '../src/database/prisma.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;
const oldPassword = 'old-password-for-qa';
const newPassword = 'new-password-for-qa';

run('Forgot password (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let auth: AuthService;
  let resets: PasswordResetService;
  let email: string;
  let userId: string;
  let slugs: string[];
  const passwords = new PasswordService();
  const settings = {
    PUBLIC_APP_URL: 'http://localhost:3000',
    ONBOARDING_EMAIL_PROVIDER: 'gmail',
  };

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1)))
      throw new Error('Use a disposable test database.');
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    auth = new AuthService(db, new AuditService(db), passwords, new SessionTokenService());
    resets = new PasswordResetService(db, new ConfigService(settings), passwords);
  });
  // One person who belongs to two workspaces.
  beforeEach(async () => {
    email = `${randomUUID()}@reset.test`;
    slugs = [randomUUID(), randomUUID()];
    const user = await prisma.user.create({
      data: {
        email,
        displayName: 'Reset QA',
        passwordHash: await passwords.hashPassword(oldPassword),
        memberships: {
          create: slugs.map((slug) => ({
            status: 'ACTIVE',
            tenant: { create: { name: 'Reset QA', slug } },
          })),
        },
      },
    });
    userId = user.id;
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const emails = () =>
    prisma.onboardingEmail.findMany({
      where: { recipient: email },
      orderBy: { createdAt: 'desc' },
    });
  const askForLink = async () => {
    await resets.request(email);
    const [mail] = await emails();
    return /\/reset-password#token=([a-f0-9]{64})/.exec(mail?.body ?? '')?.[1] ?? '';
  };
  const login = (tenantSlug: string, password: string) =>
    auth.login({ tenantSlug, email, password });

  it('changes the password and signs the person out of every workspace', async () => {
    for (const slug of slugs) await login(slug, oldPassword);
    const token = await askForLink();
    const saved = await prisma.passwordReset.findFirstOrThrow({ where: { userId } });
    expect(token).toHaveLength(64);
    expect(saved.tokenHash).not.toBe(token);
    const minutesLeft = (saved.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutesLeft).toBeGreaterThan(29);
    expect(minutesLeft).toBeLessThanOrEqual(30);

    await resets.reset(token, newPassword);

    expect(await prisma.session.count({ where: { userId, revokedAt: null } })).toBe(0);
    await expect(login(slugs[0], oldPassword)).rejects.toMatchObject({ status: 401 });
    await expect(login(slugs[1], newPassword)).resolves.toMatchObject({ userId });
    expect(await prisma.auditEvent.count({ where: { userId, action: 'PASSWORD_RESET' } })).toBe(2);
    expect((await emails())[0].subject).toBe('Your Ordra password was changed');
  });

  it('accepts a link only once', async () => {
    const token = await askForLink();
    const results = await Promise.allSettled([
      resets.reset(token, newPassword),
      resets.reset(token, `${newPassword}-2`),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    await expect(resets.reset(token, newPassword)).rejects.toMatchObject({ status: 400 });
  });

  it('refuses expired, replaced and made-up links', async () => {
    const first = await askForLink();
    const second = await askForLink();
    expect(second).not.toBe(first);
    await expect(resets.reset(first, newPassword)).rejects.toMatchObject({ status: 400 });
    await expect(resets.reset('a'.repeat(64), newPassword)).rejects.toMatchObject({ status: 400 });

    await prisma.passwordReset.updateMany({ where: { userId }, data: { expiresAt: new Date() } });
    await expect(resets.reset(second, newPassword)).rejects.toMatchObject({ status: 400 });
    await expect(login(slugs[0], oldPassword)).resolves.toMatchObject({ userId });
  });

  it('gives the same reply for an unknown email and sends nothing', async () => {
    const known = await resets.request(email);
    email = `${randomUUID()}@reset.test`;

    expect(await resets.request(email)).toEqual(known);
    expect(known.message).toBe('If this account exists, we sent a link.');
    expect(await emails()).toHaveLength(0);
  });

  it('sends nothing to someone who has not accepted their invitation yet', async () => {
    await prisma.user.update({ where: { id: userId }, data: { passwordHash: null } });
    await resets.request(email);
    expect(await emails()).toHaveLength(0);
  });

  it('sends at most three links in 15 minutes and keeps the last one working', async () => {
    await Promise.all([1, 2, 3, 4, 5].map(() => resets.request(email)));
    expect(await emails()).toHaveLength(3);
    expect(await prisma.passwordReset.count({ where: { userId, usedAt: null } })).toBe(1);
  });

  describe('Change password', () => {
    // The browser the person is using, and another one in their second workspace.
    let current: { userId: string; sessionId: string };
    beforeEach(async () => {
      const { accessToken } = await login(slugs[0], oldPassword);
      await login(slugs[1], oldPassword);
      const session = await auth.findActiveSessionFromAuthorizationHeader(`Bearer ${accessToken}`);
      current = { userId, sessionId: session!.id };
    });
    const openSessions = () =>
      prisma.session.findMany({ where: { userId, revokedAt: null }, select: { id: true } });

    it('keeps this browser signed in and signs out the others', async () => {
      const token = await askForLink();
      await resets.change(current, oldPassword, newPassword);

      expect(await openSessions()).toEqual([{ id: current.sessionId }]);
      await expect(login(slugs[0], oldPassword)).rejects.toMatchObject({ status: 401 });
      await expect(login(slugs[1], newPassword)).resolves.toMatchObject({ userId });
      await expect(resets.reset(token, newPassword)).rejects.toMatchObject({ status: 400 });
      expect(await prisma.auditEvent.count({ where: { userId, action: 'PASSWORD_CHANGED' } })).toBe(
        2,
      );
      const [notice, link] = await emails();
      expect(notice.subject).toBe('Your Ordra password was changed');
      expect(link).toMatchObject({ status: 'SUPERSEDED', body: '' });
    });

    it('changes nothing when the current password is wrong', async () => {
      // Not 401: the website signs people out when it gets a 401.
      await expect(resets.change(current, 'wrong-password', newPassword)).rejects.toMatchObject({
        status: 400,
      });
      expect(await openSessions()).toHaveLength(2);
      await expect(login(slugs[0], oldPassword)).resolves.toMatchObject({ userId });
    });

    it('refuses the same password again', async () => {
      await expect(resets.change(current, oldPassword, oldPassword)).rejects.toMatchObject({
        status: 400,
      });
    });

    it('accepts only one of two changes made together', async () => {
      const results = await Promise.allSettled([
        resets.change(current, oldPassword, newPassword),
        resets.change(current, oldPassword, `${newPassword}-2`),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    });
  });

  it('says so when emails are switched off', async () => {
    const config = new ConfigService({ ...settings, ONBOARDING_EMAIL_PROVIDER: 'disabled' });
    const off = new PasswordResetService(prisma as PrismaService, config, passwords);
    await expect(off.request(email)).rejects.toMatchObject({ status: 503 });
  });
});
