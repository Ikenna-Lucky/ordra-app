import {
  MembershipStatus,
  PartnerType,
  Prisma,
  PlatformPlanStatus,
  PrismaClient,
  ProductType,
  TenantSubscriptionStatus,
} from '@prisma/client';
import { ORDRA_PERMISSIONS } from '../../src/access/permissions';
import { PasswordService } from '../../src/auth/password.service';
import { seedMarketProfiles } from './market-profiles.seed';

const prisma = new PrismaClient();
const passwords = new PasswordService();

const DEMO_TENANT_SLUG = 'ordra-demo';
const DEMO_OWNER_EMAIL = 'owner@ordra-demo.test';
const DEMO_OWNER_PASSWORD = 'password123';
const DEMO_EFFECTIVE_FROM = new Date('2026-10-01T00:00:00.000Z');

async function main() {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.tenant.findUnique({
      where: { slug: DEMO_TENANT_SLUG },
      select: { baseCurrency: true },
    });
    if (existing && existing.baseCurrency !== 'USD')
      throw new Error(
        'The USD demo workspace already uses another currency. Its records must not be relabelled.',
      );
    await seedMarketProfiles(tx);

    const usMarket = await tx.marketProfile.findUniqueOrThrow({
      where: { code: 'US' },
    });

    for (const permission of ORDRA_PERMISSIONS) {
      await tx.permission.upsert({
        where: { key: permission.key },
        update: { description: permission.description },
        create: permission,
      });
    }
    const permissions = await tx.permission.findMany({
      where: { key: { in: ORDRA_PERMISSIONS.map((permission) => permission.key) } },
      select: { id: true },
    });

    const plan = await tx.platformPlan.upsert({
      where: { code: 'local-demo' },
      update: {
        name: 'Local Demo',
        status: PlatformPlanStatus.ACTIVE,
        priceMinor: 0,
        currencyCode: 'USD',
        limitsJson: {
          users: 10,
          branches: 3,
          warehouses: 5,
          note: 'Local demo plan for frontend development.',
        },
      },
      create: {
        code: 'local-demo',
        name: 'Local Demo',
        status: PlatformPlanStatus.ACTIVE,
        priceMinor: 0,
        currencyCode: 'USD',
        limitsJson: {
          users: 10,
          branches: 3,
          warehouses: 5,
          note: 'Local demo plan for frontend development.',
        },
      },
    });

    await tx.platformPlanMarketPrice.upsert({
      where: {
        platformPlanId_marketProfileId: {
          platformPlanId: plan.id,
          marketProfileId: usMarket.id,
        },
      },
      update: {
        priceMinor: 0,
        currencyCode: 'USD',
        isActive: true,
      },
      create: {
        platformPlanId: plan.id,
        marketProfileId: usMarket.id,
        priceMinor: 0,
        currencyCode: 'USD',
        isActive: true,
      },
    });

    const tenant = await tx.tenant.upsert({
      where: { slug: DEMO_TENANT_SLUG },
      update: {
        name: 'Ordra Demo Stores',
        marketProfileId: usMarket.id,
        countryCode: 'US',
        baseCurrency: 'USD',
      },
      create: {
        name: 'Ordra Demo Stores',
        slug: DEMO_TENANT_SLUG,
        marketProfileId: usMarket.id,
        countryCode: 'US',
        baseCurrency: 'USD',
      },
    });

    await tx.tenantMarketSettings.upsert({
      where: { tenantId: tenant.id },
      update: {
        marketProfileId: usMarket.id,
        countryCode: 'US',
        baseCurrency: 'USD',
        timezone: usMarket.defaultTimezone,
        locale: usMarket.defaultLocale,
        taxLabel: usMarket.taxLabel,
        supportedCurrenciesJson: ['USD'],
        enabledPaymentProvidersJson: usMarket.paymentProvidersJson as Prisma.InputJsonValue,
        invoiceComplianceJson: usMarket.invoiceComplianceJson as Prisma.InputJsonValue,
      },
      create: {
        tenantId: tenant.id,
        marketProfileId: usMarket.id,
        countryCode: 'US',
        baseCurrency: 'USD',
        timezone: usMarket.defaultTimezone,
        locale: usMarket.defaultLocale,
        taxLabel: usMarket.taxLabel,
        supportedCurrenciesJson: ['USD'],
        enabledPaymentProvidersJson: usMarket.paymentProvidersJson as Prisma.InputJsonValue,
        invoiceComplianceJson: usMarket.invoiceComplianceJson as Prisma.InputJsonValue,
      },
    });

    const branch = await tx.branch.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: 'MAIN' } },
      update: {
        name: 'Main Branch',
        isActive: true,
      },
      create: {
        tenantId: tenant.id,
        code: 'MAIN',
        name: 'Main Branch',
      },
    });

    const warehouse = await tx.warehouse.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: 'MAIN' } },
      update: {
        branchId: branch.id,
        name: 'Main Warehouse',
        isActive: true,
      },
      create: {
        tenantId: tenant.id,
        branchId: branch.id,
        code: 'MAIN',
        name: 'Main Warehouse',
      },
    });

    const admin = await tx.user.upsert({
      where: { email: DEMO_OWNER_EMAIL },
      update: {
        displayName: 'Demo Owner',
        passwordHash: await passwords.hashPassword(DEMO_OWNER_PASSWORD),
      },
      create: {
        email: DEMO_OWNER_EMAIL,
        displayName: 'Demo Owner',
        passwordHash: await passwords.hashPassword(DEMO_OWNER_PASSWORD),
      },
    });

    const adminRole = await tx.role.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: 'Tenant Admin' } },
      update: {
        description: 'Full tenant administrator for the Ordra demo workspace.',
        isSystem: true,
      },
      create: {
        tenantId: tenant.id,
        name: 'Tenant Admin',
        description: 'Full tenant administrator for the Ordra demo workspace.',
        isSystem: true,
      },
    });

    await tx.rolePermission.createMany({
      data: permissions.map((permission) => ({
        roleId: adminRole.id,
        permissionId: permission.id,
      })),
      skipDuplicates: true,
    });

    const membership = await tx.membership.upsert({
      where: { tenantId_userId: { tenantId: tenant.id, userId: admin.id } },
      update: { status: MembershipStatus.ACTIVE },
      create: {
        tenantId: tenant.id,
        userId: admin.id,
        status: MembershipStatus.ACTIVE,
      },
    });

    await tx.membershipRole.upsert({
      where: { membershipId_roleId: { membershipId: membership.id, roleId: adminRole.id } },
      update: {},
      create: { membershipId: membership.id, roleId: adminRole.id },
    });

    await tx.membershipBranchScope.upsert({
      where: { membershipId_branchId: { membershipId: membership.id, branchId: branch.id } },
      update: {},
      create: { membershipId: membership.id, branchId: branch.id },
    });

    await tx.membershipWarehouseScope.upsert({
      where: {
        membershipId_warehouseId: {
          membershipId: membership.id,
          warehouseId: warehouse.id,
        },
      },
      update: {},
      create: { membershipId: membership.id, warehouseId: warehouse.id },
    });

    const currentPeriodStart = new Date('2026-10-01T00:00:00.000Z');
    const currentPeriodEnd = new Date('2026-12-31T23:59:59.000Z');
    const subscription = await tx.tenantSubscription.findFirst({
      where: { tenantId: tenant.id, platformPlanId: plan.id },
    });

    if (subscription) {
      await tx.tenantSubscription.update({
        where: { id: subscription.id },
        data: {
          status: TenantSubscriptionStatus.ACTIVE,
          currentPeriodStart,
          currentPeriodEnd,
          graceUntil: null,
        },
      });
    } else {
      await tx.tenantSubscription.create({
        data: {
          tenantId: tenant.id,
          platformPlanId: plan.id,
          status: TenantSubscriptionStatus.ACTIVE,
          currentPeriodStart,
          currentPeriodEnd,
        },
      });
    }

    const unitEach = await tx.unitOfMeasure.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: 'EA' } },
      update: { name: 'Each', baseDimension: 'count', isActive: true },
      create: {
        tenantId: tenant.id,
        code: 'EA',
        name: 'Each',
        baseDimension: 'count',
      },
    });

    const category = await tx.productCategory.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: 'GROC' } },
      update: { name: 'Groceries', isActive: true },
      create: {
        tenantId: tenant.id,
        code: 'GROC',
        name: 'Groceries',
      },
    });

    const products = [
      { sku: 'RICE-50KG', name: 'Premium Rice 50kg', price: 7800000, reorderLevel: '10' },
      { sku: 'OIL-25L', name: 'Vegetable Oil 25L', price: 4200000, reorderLevel: '8' },
      { sku: 'SOAP-CTN', name: 'Laundry Soap Carton', price: 1850000, reorderLevel: '12' },
    ];

    const createdProducts = [];
    for (const product of products) {
      createdProducts.push(
        await tx.product.upsert({
          where: { tenantId_sku: { tenantId: tenant.id, sku: product.sku } },
          update: {
            name: product.name,
            categoryId: category.id,
            baseUnitId: unitEach.id,
            productType: ProductType.STOCKED,
            sellingPriceMinor: product.price,
            currencyCode: 'USD',
            reorderLevel: product.reorderLevel,
            isActive: true,
          },
          create: {
            tenantId: tenant.id,
            sku: product.sku,
            name: product.name,
            categoryId: category.id,
            baseUnitId: unitEach.id,
            productType: ProductType.STOCKED,
            sellingPriceMinor: product.price,
            currencyCode: 'USD',
            reorderLevel: product.reorderLevel,
          },
        }),
      );
    }

    await tx.partner.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: 'CUST-WALKIN' } },
      update: {
        partnerType: PartnerType.CUSTOMER,
        name: 'Walk-in Customers',
        city: 'Lagos',
        state: 'Lagos',
        isActive: true,
      },
      create: {
        tenantId: tenant.id,
        code: 'CUST-WALKIN',
        partnerType: PartnerType.CUSTOMER,
        name: 'Walk-in Customers',
        city: 'Lagos',
        state: 'Lagos',
      },
    });

    await tx.partner.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: 'SUP-LAGOS-MART' } },
      update: {
        partnerType: PartnerType.SUPPLIER,
        name: 'Lagos Market Supplies',
        city: 'Lagos',
        state: 'Lagos',
        paymentTermsDays: 14,
        isActive: true,
      },
      create: {
        tenantId: tenant.id,
        code: 'SUP-LAGOS-MART',
        partnerType: PartnerType.SUPPLIER,
        name: 'Lagos Market Supplies',
        city: 'Lagos',
        state: 'Lagos',
        paymentTermsDays: 14,
      },
    });

    const priceList = await tx.priceList.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: 'RETAIL' } },
      update: {
        name: 'Retail Price List',
        currencyCode: 'USD',
        isDefault: true,
        isActive: true,
      },
      create: {
        tenantId: tenant.id,
        code: 'RETAIL',
        name: 'Retail Price List',
        currencyCode: 'USD',
        isDefault: true,
      },
    });

    for (const product of createdProducts) {
      await tx.priceListItem.upsert({
        where: {
          priceListId_productId_effectiveFrom: {
            priceListId: priceList.id,
            productId: product.id,
            effectiveFrom: DEMO_EFFECTIVE_FROM,
          },
        },
        update: {
          unitPriceMinor: product.sellingPriceMinor ?? 0,
          effectiveTo: null,
        },
        create: {
          tenantId: tenant.id,
          priceListId: priceList.id,
          productId: product.id,
          unitPriceMinor: product.sellingPriceMinor ?? 0,
          effectiveFrom: DEMO_EFFECTIVE_FROM,
        },
      });
    }

    await tx.auditEvent.create({
      data: {
        tenantId: tenant.id,
        userId: admin.id,
        action: 'DEMO_DATA_SEEDED',
        entityType: 'Tenant',
        entityId: tenant.id,
        metadata: {
          tenantSlug: tenant.slug,
          adminEmail: admin.email,
          branchCode: branch.code,
          warehouseCode: warehouse.code,
          productSkus: products.map((product) => product.sku),
        },
      },
    });
  });

  console.log('Ordra demo seed complete.');
  console.log(`Tenant slug: ${DEMO_TENANT_SLUG}`);
  console.log(`Owner email: ${DEMO_OWNER_EMAIL}`);
  console.log(`Owner password: ${DEMO_OWNER_PASSWORD}`);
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
