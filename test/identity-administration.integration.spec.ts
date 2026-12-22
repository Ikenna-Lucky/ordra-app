import { PrismaClient } from '@prisma/client';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AccessController } from '../src/access/access.controller';
import { AccessGuard } from '../src/access/access.guard';
import { AccessService } from '../src/access/access.service';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { PasswordService } from '../src/auth/password.service';
import { SessionTokenService } from '../src/auth/session-token.service';
import { SubscriptionAccessService } from '../src/auth/subscription-access.service';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/database/prisma.service';
import { IdentityController } from '../src/identity/identity.controller';
import { IdentityService } from '../src/identity/identity.service';
import { administrationFixture } from './administration-fixture';
import { ConfigService } from '@nestjs/config';
import { MemberInvitationsService } from '../src/identity/member-invitations.service';

const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
const run = databaseUrl ? describe : describe.skip;

run('Identity administration protections (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let access: AccessService;
  let identity: IdentityService;
  let invitations: MemberInvitationsService;
  async function acceptInvitation(membershipId: string) {
    const member = await prisma.membership.findUniqueOrThrow({
      where: { id: membershipId },
      include: { user: true },
    });
    const mail = await prisma.onboardingEmail.findFirstOrThrow({
      where: { recipient: member.user.email },
      orderBy: { createdAt: 'desc' },
    });
    await invitations.accept(
      /token=([a-f0-9]{64})/.exec(mail.body)![1],
      'existing-qa-password-123',
    );
  }
  let admin: Awaited<ReturnType<typeof administrationFixture>>;
  let tenantId: string;

  beforeAll(() => {
    if (!/(?:^|_)(?:test|qa)$/.test(new URL(databaseUrl!).pathname.slice(1))) {
      throw new Error('Use a disposable test database.');
    }
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    const db = prisma as PrismaService;
    access = new AccessService(db);
    invitations = new MemberInvitationsService(
      db,
      new ConfigService({
        PUBLIC_APP_URL: 'http://localhost:3000',
        ONBOARDING_EMAIL_PROVIDER: 'gmail',
      }),
      new PasswordService(),
    );
    identity = new IdentityService(db, invitations);
  });

  beforeEach(async () => {
    const tenant = await prisma.tenant.create({
      data: { name: 'Administration QA', slug: `admin-${randomUUID()}` },
    });
    tenantId = tenant.id;
    admin = await administrationFixture(prisma, tenantId);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function limitedAdministrator() {
    const actor = await administrationFixture(prisma, tenantId);
    await prisma.rolePermission.deleteMany({
      where: {
        roleId: actor.role.id,
        permission: { key: 'exports.manage' },
      },
    });
    return actor;
  }

  it('blocks permission escalation through role creation, grants, invitations and assignments', async () => {
    const limited = await limitedAdministrator();
    const powerful = await access.createRole(admin.context, {
      name: 'Exporter',
      permissionKeys: ['exports.manage'],
    });
    const target = await identity.inviteMember(admin.context, {
      email: `${randomUUID()}@example.test`,
      displayName: 'Target',
    });
    const auditCount = await prisma.auditEvent.count({ where: { tenantId } });
    await expect(
      access.createRole(limited.context, {
        name: 'Escalation',
        permissionKeys: ['exports.manage'],
      }),
    ).rejects.toThrow('do not hold');
    await expect(
      access.grantPermission(limited.context, limited.role.id, 'exports.manage'),
    ).rejects.toThrow('do not hold');
    await expect(
      identity.assignRole(limited.context, target.id, { roleId: powerful.id }),
    ).rejects.toThrow('do not hold');
    await expect(
      identity.inviteMember(limited.context, {
        email: `${randomUUID()}@example.test`,
        displayName: 'Blocked',
        roleIds: [powerful.id],
      }),
    ).rejects.toThrow('do not hold');
    await expect(identity.activateMember(limited.context, admin.member.id)).rejects.toThrow(
      'do not hold',
    );
    await expect(identity.disableMember(limited.context, admin.member.id)).rejects.toThrow(
      'do not hold',
    );
    await expect(
      access.revokePermission(limited.context, admin.role.id, 'audit.events.read'),
    ).rejects.toThrow('do not hold');
    expect(await prisma.auditEvent.count({ where: { tenantId } })).toBe(auditCount);
    expect(await prisma.role.count({ where: { tenantId, name: 'Escalation' } })).toBe(0);
    expect(await prisma.membershipRole.count({ where: { membershipId: target.id } })).toBe(0);
  });

  it('allows delegation of held permissions and records the actor for each change', async () => {
    const limited = await limitedAdministrator();
    const role = await access.createRole(limited.context, {
      name: 'Auditor',
      permissionKeys: ['audit.events.read'],
    });
    const target = await identity.inviteMember(limited.context, {
      email: `${randomUUID()}@example.test`,
      displayName: 'Auditor',
      roleIds: [role.id],
    });
    await acceptInvitation(target.id);
    await identity.removeRole(limited.context, target.id, role.id);
    await identity.assignRole(limited.context, target.id, { roleId: role.id });
    await access.grantPermission(limited.context, role.id, 'sales.orders.read');
    await access.revokePermission(limited.context, role.id, 'sales.orders.read');
    await identity.disableMember(limited.context, target.id);
    const events = await prisma.auditEvent.findMany({ where: { tenantId } });
    expect(events).toHaveLength(8);
    expect(
      events
        .filter((event) => event.action !== 'MEMBER_INVITATION_ACCEPTED')
        .every((event) => event.userId === limited.context.userId),
    ).toBe(true);
    expect(events.find((event) => event.action === 'MEMBER_INVITATION_ACCEPTED')?.userId).toBe(
      target.userId,
    );
  });

  it('protects the last administrator even when permissions come from several roles', async () => {
    const memberRole = await prisma.role.create({
      data: {
        tenantId,
        name: 'Member management',
        permissions: {
          create: {
            permission: { connect: { key: 'identity.members.manage' } },
          },
        },
      },
    });
    await prisma.membershipRole.create({
      data: { membershipId: admin.member.id, roleId: memberRole.id },
    });
    await access.revokePermission(admin.context, admin.role.id, 'identity.members.manage');
    await expect(
      identity.removeRole(admin.context, admin.member.id, memberRole.id),
    ).rejects.toThrow('at least one active administrator');
    for (const key of ['access.roles.manage', 'locations.all']) {
      await expect(access.revokePermission(admin.context, admin.role.id, key)).rejects.toThrow(
        'at least one active administrator',
      );
    }
    await expect(identity.disableMember(admin.context, admin.member.id)).rejects.toThrow(
      'own membership',
    );
    expect(
      await prisma.rolePermission.count({
        where: {
          roleId: admin.role.id,
          permission: { key: { in: ['access.roles.manage', 'locations.all'] } },
        },
      }),
    ).toBe(2);
  });

  it('does not count invited or disabled administrators as replacements', async () => {
    const replacement = await administrationFixture(prisma, tenantId);
    for (const status of ['INVITED', 'DISABLED'] as const) {
      await prisma.membership.update({ where: { id: replacement.member.id }, data: { status } });
      await expect(
        identity.removeRole(admin.context, admin.member.id, admin.role.id),
      ).rejects.toThrow('at least one active administrator');
    }
    await identity.activateMember(admin.context, replacement.member.id);
    await identity.removeRole(admin.context, admin.member.id, admin.role.id);
    expect(await prisma.membershipRole.count({ where: { membershipId: admin.member.id } })).toBe(0);
  });

  it('keeps an administrator when two demotions run concurrently', async () => {
    const second = await administrationFixture(prisma, tenantId);
    const results = await Promise.allSettled([
      identity.removeRole(admin.context, admin.member.id, admin.role.id),
      identity.removeRole(second.context, second.member.id, second.role.id),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({
      message: expect.stringContaining('at least one active administrator') as string,
    });
    expect(await prisma.membershipRole.count({ where: { membership: { tenantId } } })).toBe(1);
    expect(
      await prisma.auditEvent.count({ where: { tenantId, action: 'MEMBER_ROLE_REMOVED' } }),
    ).toBe(1);
  });

  it('preserves a shared user profile and isolates membership and session changes by tenant', async () => {
    const other = await prisma.tenant.create({ data: { name: 'Other', slug: randomUUID() } });
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        displayName: 'Original name',
        passwordHash: await new PasswordService().hashPassword('existing-qa-password-123'),
      },
    });
    const foreign = await prisma.membership.create({
      data: {
        tenantId: other.id,
        userId: user.id,
        status: 'ACTIVE',
      },
    });
    const invited = await identity.inviteMember(admin.context, {
      email: user.email.toUpperCase(),
      displayName: 'Attempted rename',
    });
    expect(invited.user.displayName).toBe('Original name');
    expect(invited.user).not.toHaveProperty('passwordHash');
    await expect(
      identity.inviteMember(admin.context, {
        email: user.email,
        displayName: 'Another rename',
      }),
    ).rejects.toThrow('already has a membership');
    await acceptInvitation(invited.id);
    const session = await prisma.session.create({
      data: {
        tenantId,
        userId: user.id,
        membershipId: invited.id,
        tokenHash: randomUUID(),
        expiresAt: new Date('2099-01-01'),
      },
    });
    const foreignSession = await prisma.session.create({
      data: {
        tenantId: other.id,
        userId: user.id,
        membershipId: foreign.id,
        tokenHash: randomUUID(),
        expiresAt: new Date('2099-01-01'),
      },
    });
    await expect(identity.activateMember(admin.context, foreign.id)).rejects.toThrow('not found');
    await expect(identity.disableMember(admin.context, foreign.id)).rejects.toThrow('not found');
    await identity.disableMember(admin.context, invited.id);
    await identity.activateMember(admin.context, invited.id);
    expect(
      (await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).revokedAt,
    ).not.toBeNull();
    expect(
      (await prisma.session.findUniqueOrThrow({ where: { id: foreignSession.id } })).revokedAt,
    ).toBeNull();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      displayName: user.displayName,
      passwordHash: user.passwordHash,
    });
  });

  it('rejects stale or missing actor contexts', async () => {
    const stale = await administrationFixture(prisma, tenantId);
    await identity.disableMember(admin.context, stale.member.id);
    await expect(access.createRole(stale.context, { name: 'Stale request' })).rejects.toThrow(
      'current permissions',
    );
    await expect(
      identity.inviteMember(
        { tenantId },
        {
          email: `${randomUUID()}@example.test`,
          displayName: 'No actor',
        },
      ),
    ).rejects.toThrow('current permissions');
  });

  it('rejects foreign roles and invalid warehouse assignments without creating members', async () => {
    const other = await prisma.tenant.create({ data: { name: 'Other', slug: randomUUID() } });
    const foreign = await administrationFixture(prisma, other.id);
    await expect(
      identity.inviteMember(admin.context, {
        email: `${randomUUID()}@example.test`,
        displayName: 'Foreign role',
        roleIds: [foreign.role.id],
      }),
    ).rejects.toThrow('Role not found');
    await expect(
      identity.assignRole(admin.context, admin.member.id, { roleId: foreign.role.id }),
    ).rejects.toThrow('Role not found');
    const branch = await prisma.branch.create({ data: { tenantId, code: 'A', name: 'A' } });
    const warehouse = await prisma.warehouse.create({
      data: {
        tenantId,
        branchId: branch.id,
        code: 'A1',
        name: 'A1',
      },
    });
    await expect(
      identity.inviteMember(admin.context, {
        email: `${randomUUID()}@example.test`,
        displayName: 'Missing branch',
        warehouseIds: [warehouse.id],
      }),
    ).rejects.toThrow('selected active branches');
    expect(await prisma.membership.count({ where: { tenantId } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { tenantId } })).toBe(0);
  });

  it('protects administrators sharing a role and refreshes permissions after revocation', async () => {
    const second = await administrationFixture(prisma, tenantId);
    await prisma.membershipRole.deleteMany({ where: { membershipId: second.member.id } });
    await prisma.membershipRole.create({
      data: { membershipId: second.member.id, roleId: admin.role.id },
    });
    await expect(
      access.revokePermission(admin.context, admin.role.id, 'locations.all'),
    ).rejects.toThrow('at least one active administrator');
    const limited = await limitedAdministrator();
    await access.revokePermission(admin.context, limited.role.id, 'access.roles.manage');
    await expect(
      access.createRole(limited.context, { name: 'Revoked permission' }),
    ).rejects.toThrow('current permissions');
  });

  it('enforces the protections and validates member inputs through authenticated HTTP routes', async () => {
    const db = prisma as PrismaService;
    const tokens = new SessionTokenService();
    const module = await Test.createTestingModule({
      controllers: [IdentityController, AccessController],
      providers: [
        AccessGuard,
        SubscriptionAccessService,
        { provide: IdentityService, useValue: identity },
        { provide: AccessService, useValue: access },
        {
          provide: AuthService,
          useValue: new AuthService(db, new AuditService(db), new PasswordService(), tokens),
        },
      ],
    }).compile();
    const app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    try {
      const plan = await prisma.platformPlan.create({
        data: { code: randomUUID(), name: 'QA', priceMinor: 0 },
      });
      await prisma.tenantSubscription.create({
        data: {
          tenantId,
          platformPlanId: plan.id,
          status: 'ACTIVE',
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date('2099-01-01'),
        },
      });
      async function tokenFor(actor: typeof admin) {
        const token = tokens.createToken();
        await prisma.session.create({
          data: {
            tenantId,
            userId: actor.context.userId,
            membershipId: actor.member.id,
            tokenHash: tokens.hashToken(token),
            expiresAt: new Date('2099-01-01'),
          },
        });
        return token;
      }
      const port = ((app.getHttpServer() as Server).address() as AddressInfo).port;
      const adminToken = await tokenFor(admin);
      async function request(path: string, method: string, token: string, body?: unknown) {
        return fetch(`http://127.0.0.1:${port}${path}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      }
      expect(
        (
          await request(
            `/access/roles/${admin.role.id}/permissions/locations.all`,
            'DELETE',
            adminToken,
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await request('/identity/members', 'POST', adminToken, {
            email: `${randomUUID()}@example.test`,
            displayName: 'Invalid',
            roleIds: [7],
          })
        ).status,
      ).toBe(400);
      const limitedToken = await tokenFor(await limitedAdministrator());
      expect(
        (
          await request('/access/roles', 'POST', limitedToken, {
            name: 'Blocked',
            permissionKeys: ['exports.manage'],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await request('/identity/members', 'POST', adminToken, {
            email: `${randomUUID()}@example.test`,
            displayName: 'Allowed',
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await request('/identity/members', 'POST', '', {
            email: `${randomUUID()}@example.test`,
            displayName: 'Unauthenticated',
          })
        ).status,
      ).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('rolls member changes and session revocation back when audit persistence fails', async () => {
    const target = await identity.inviteMember(admin.context, {
      email: `${randomUUID()}@example.test`,
      displayName: 'Target',
    });
    await acceptInvitation(target.id);
    await identity.disableMember(admin.context, target.id);
    const role = await access.createRole(admin.context, {
      name: 'Reader',
      permissionKeys: ['sales.orders.read'],
    });
    const session = await prisma.session.create({
      data: {
        tenantId,
        userId: target.userId,
        membershipId: target.id,
        tokenHash: randomUUID(),
        expiresAt: new Date('2099-01-01'),
      },
    });
    // Restrict the failure to this tenant so unrelated test fixtures can still write audit events.
    await prisma.$executeRawUnsafe(`CREATE FUNCTION qa_reject_member_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."tenantId" = '${tenantId}' AND NEW."action" LIKE 'MEMBER_%' THEN
          RAISE EXCEPTION 'qa member audit failure';
        END IF;
        RETURN NEW;
      END; $$;`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER qa_reject_member_audit_before_insert
      BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION qa_reject_member_audit();`);
    try {
      await expect(identity.activateMember(admin.context, target.id)).rejects.toThrow(
        'qa member audit failure',
      );
      await expect(identity.disableMember(admin.context, target.id)).rejects.toThrow(
        'qa member audit failure',
      );
      await expect(
        identity.assignRole(admin.context, target.id, { roleId: role.id }),
      ).rejects.toThrow('qa member audit failure');
      await prisma.membershipRole.create({ data: { membershipId: target.id, roleId: role.id } });
      await expect(identity.removeRole(admin.context, target.id, role.id)).rejects.toThrow(
        'qa member audit failure',
      );
      const email = `${randomUUID()}@example.test`;
      await expect(
        identity.inviteMember(admin.context, { email, displayName: 'Rollback' }),
      ).rejects.toThrow('qa member audit failure');
      expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
      expect((await prisma.membership.findUniqueOrThrow({ where: { id: target.id } })).status).toBe(
        'DISABLED',
      );
      expect(
        (await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).revokedAt,
      ).toBeNull();
      expect(
        await prisma.membershipRole.count({ where: { membershipId: target.id, roleId: role.id } }),
      ).toBe(1);
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP TRIGGER qa_reject_member_audit_before_insert ON "AuditEvent"',
      );
      await prisma.$executeRawUnsafe('DROP FUNCTION qa_reject_member_audit()');
    }
  });
});
