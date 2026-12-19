import 'dotenv/config';
import { PrismaClient, PlatformOperatorRole } from '@prisma/client';
import { PasswordService } from '../src/auth/password.service';
const prisma = new PrismaClient();
async function main() {
  const email = process.env.ORDRA_PLATFORM_OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.ORDRA_PLATFORM_OWNER_PASSWORD;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 12)
    throw new Error('Set ORDRA_PLATFORM_OWNER_EMAIL and a password of at least 12 characters.');
  if (await prisma.platformOperator.count())
    throw new Error(
      'A platform operator already exists. Use the existing account; this command cannot replace it.',
    );
  const passwordHash = await new PasswordService().hashPassword(password);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(619312)`;
    if (await tx.platformOperator.count()) throw new Error('A platform operator already exists.');
    const owner = await tx.platformOperator.create({
      data: { email, displayName: 'Ordra owner', passwordHash, role: PlatformOperatorRole.OWNER },
    });
    await tx.platformAuditEvent.create({
      data: {
        operatorId: owner.id,
        action: 'PLATFORM_OWNER_BOOTSTRAPPED',
        entityType: 'PlatformOperator',
        entityId: owner.id,
      },
    });
  });
  console.log('Platform owner created. Sign in at /platform/access-requests.');
}
main()
  .catch(() => {
    console.error(
      'Could not create a platform owner. Check the environment and whether an operator already exists.',
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
