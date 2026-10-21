import { PrismaClient } from '@prisma/client';
import { ORDRA_PERMISSIONS } from '../../src/access/permissions';
import { seedMarketProfiles } from './market-profiles.seed';
import { seedInvitedBetaPlan } from './invited-beta-plan.seed';

const prisma = new PrismaClient();

async function main() {
  await seedMarketProfiles(prisma);
  await seedInvitedBetaPlan(prisma);

  for (const permission of ORDRA_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key: permission.key },
      update: { description: permission.description },
      create: permission,
    });
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
