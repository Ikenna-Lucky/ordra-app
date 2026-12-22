import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { IdentityService } from '../src/identity/identity.service';
import { administrationFixture } from './administration-fixture';
import { ConfigService } from '@nestjs/config';
import { MemberInvitationsService } from '../src/identity/member-invitations.service';
import { PasswordService } from '../src/auth/password.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Member response privacy (PostgreSQL)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    const database = new URL(databaseUrl!);
    if (!/(?:^|_)(?:test|qa)$/.test(database.pathname.slice(1))) {
      throw new Error('Use a disposable database whose name ends in _test or _qa.');
    }
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('keeps credentials out of member reads and mutations without changing stored credentials', async () => {
    const suffix = randomUUID();
    const tenant = await prisma.tenant.create({
      data: { name: 'Identity QA', slug: `identity-${suffix}` },
    });
    const otherTenant = await prisma.tenant.create({
      data: { name: 'Other identity QA', slug: `other-identity-${suffix}` },
    });
    const password = 'existing-password-for-qa';
    const passwordHash = await new PasswordService().hashPassword(password);
    const user = await prisma.user.create({
      data: {
        email: `member-${suffix}@example.test`,
        displayName: 'Member',
        passwordHash,
      },
    });
    const foreignMember = await prisma.membership.create({
      data: {
        tenantId: otherTenant.id,
        userId: user.id,
        status: 'ACTIVE',
      },
    });
    const database = prisma as PrismaService;
    const invitations = new MemberInvitationsService(
      database,
      new ConfigService({
        PUBLIC_APP_URL: 'http://localhost:3000',
        ONBOARDING_EMAIL_PROVIDER: 'gmail',
      }),
      new PasswordService(),
    );
    const service = new IdentityService(database, invitations);
    const { context } = await administrationFixture(prisma, tenant.id);
    const invited = await service.inviteMember(context, {
      email: user.email,
      displayName: user.displayName,
    });
    const mail = await prisma.onboardingEmail.findFirstOrThrow({
      where: { recipient: user.email },
      orderBy: { createdAt: 'desc' },
    });
    await invitations.accept(/token=([a-f0-9]{64})/.exec(mail.body)![1], password);
    const activated = (await service.listMembers(context)).find(
      (member) => member.id === invited.id,
    )!;
    const disabled = await service.disableMember(context, invited.id);
    const members = await service.listMembers(context);

    for (const member of [
      invited,
      activated,
      disabled,
      ...members.filter((member) => member.id === invited.id),
    ]) {
      expect(member.user).toEqual({
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        createdAt: expect.any(Date) as Date,
        updatedAt: expect.any(Date) as Date,
      });
      expect(JSON.stringify(member)).not.toContain(passwordHash);
      expect(member.user).not.toHaveProperty('passwordHash');
      expect(member).not.toHaveProperty('invitationHash');
    }
    expect(members.map((member) => member.id)).toContain(invited.id);
    expect(members.map((member) => member.id)).not.toContain(foreignMember.id);
    await expect(service.activateMember(context, foreignMember.id)).rejects.toThrow();
    expect(
      await prisma.membership.findUniqueOrThrow({ where: { id: foreignMember.id } }),
    ).toMatchObject({ tenantId: otherTenant.id, status: 'ACTIVE' });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      passwordHash,
    });
  });
});
