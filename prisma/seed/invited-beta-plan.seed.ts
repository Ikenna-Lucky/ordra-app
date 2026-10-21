import { PrismaClient, Prisma, PlatformPlanStatus } from '@prisma/client';
import { INVITED_BETA_PLAN_CODE } from '../../src/common/invited-beta-plan';
import { MARKET_PROFILES } from './market-profiles.seed';

export async function seedInvitedBetaPlan(prisma: PrismaClient) {
  const plan = await prisma.platformPlan.upsert({
    where: { code: INVITED_BETA_PLAN_CODE },
    update: {},
    create: {
      code: INVITED_BETA_PLAN_CODE,
      name: 'Invited Beta',
      status: PlatformPlanStatus.ACTIVE,
      priceMinor: 0,
      currencyCode: 'USD',
      limitsJson: { note: 'Access for individually approved testers.' } as Prisma.InputJsonValue,
    },
  });

  for (const profile of MARKET_PROFILES) {
    const market = await prisma.marketProfile.findUniqueOrThrow({ where: { code: profile.code } });
    await prisma.platformPlanMarketPrice.upsert({
      where: {
        platformPlanId_marketProfileId: {
          platformPlanId: plan.id,
          marketProfileId: market.id,
        },
      },
      update: {},
      create: {
        platformPlanId: plan.id,
        marketProfileId: market.id,
        priceMinor: 0,
        currencyCode: profile.defaultCurrency,
      },
    });
  }
}
