import 'dotenv/config';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/audit/audit.service';
import { PasswordService } from '../src/auth/password.service';
import { TenantsService } from '../src/tenants/tenants.service';
import { AccessRequestsService } from '../src/access-requests/access-requests.service';
const prisma = new PrismaClient();
const rollback = new Error('ROLLBACK_ONBOARDING_CHECK');
async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Run only against a local development database.');
  const suffix = randomUUID();
  let checked = false;
  try {
    await prisma.$transaction(
      async (tx) => {
        // Reuse this transaction for nested service calls; all fixture writes roll back.
        const scoped = new Proxy(tx, {
          get(target, key) {
            if (key === '$transaction')
              return (callback: (value: typeof tx) => unknown) => callback(tx);
            return Reflect.get(target, key);
          },
        }) as unknown as PrismaService;
        const passwords = new PasswordService();
        const tenants = new TenantsService(scoped, new AuditService(scoped), passwords);
        const requests = new AccessRequestsService(
          scoped,
          new ConfigService({ PUBLIC_APP_URL: 'http://localhost:3000' }),
          tenants,
          passwords,
        );
        const operator = await tx.platformOperator.create({
          data: {
            email: `qa-${suffix}@example.test`,
            displayName: 'Rollback test',
            role: 'OWNER',
            status: 'DISABLED',
          },
        });
        const email = `owner-${suffix}@example.test`;
        await requests.create({
          company: 'Rollback-only onboarding test',
          email,
          market: 'US',
          locations: 'ONE',
          stockSetup: 'SINGLE',
          firstWorkflow: 'SALES',
        });
        const request = await tx.accessRequest.findUniqueOrThrow({ where: { email } });
        await requests.approve(
          request.id,
          { tenantSlug: `qa-${suffix}`, ownerName: 'Test owner', countryCode: 'US' },
          operator.id,
        );
        const approved = await tx.accessRequest.findUniqueOrThrow({ where: { id: request.id } });
        assert.equal(approved.status, 'APPROVED');
        assert.ok(approved.tenantId);
        assert.ok(approved.ownerUserId);
        const user = await tx.user.findUniqueOrThrow({ where: { id: approved.ownerUserId } });
        assert.equal(user.passwordHash, null);
        const emailRow = await tx.onboardingEmail.findFirstOrThrow({ where: { recipient: email } });
        const token = /token=([a-f0-9]{64})/.exec(emailRow.body)?.[1];
        assert.ok(token);
        const password = `qa-password-${suffix}`;
        await requests.accept({ token, password });
        const acceptedUser = await tx.user.findUniqueOrThrow({
          where: { id: approved.ownerUserId },
        });
        assert.ok(acceptedUser.passwordHash);
        assert.equal(await passwords.verifyPassword(password, acceptedUser.passwordHash), true);
        await assert.rejects(() => requests.accept({ token, password }));
        const audit = await tx.auditEvent.count({
          where: { tenantId: approved.tenantId, action: 'OWNER_INVITATION_ACCEPTED' },
        });
        assert.equal(audit, 1);
        checked = true;
        throw rollback;
      },
      { timeout: 60000 },
    );
  } catch (error) {
    if (error !== rollback) throw error;
  }
  assert.equal(checked, true);
  console.log(
    'Request -> approval -> atomic provisioning -> invitation -> password setup -> replay rejection passed. All test writes rolled back; no email sent.',
  );
}
main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message.slice(0, 1200) : 'Onboarding integration check failed.');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
