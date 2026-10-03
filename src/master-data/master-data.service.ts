import { Injectable, NotFoundException } from '@nestjs/common';
import { PartnerType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreatePartnerDto } from './dto/create-partner.dto';
import { CreateProductCategoryDto } from './dto/create-product-category.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { CreateUnitDto } from './dto/create-unit.dto';

@Injectable()
export class MasterDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  listUnits(context: TenantContext) {
    return this.prisma.unitOfMeasure.findMany({
      where: { tenantId: context.tenantId },
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }]
    });
  }

  async createUnit(context: TenantContext, dto: CreateUnitDto) {
    const unit = await this.prisma.unitOfMeasure.create({
      data: {
        tenantId: context.tenantId,
        code: dto.code.toUpperCase(),
        name: dto.name,
        baseDimension: dto.baseDimension ?? 'count'
      }
    });

    await this.audit.record(context, {
      action: 'UNIT_CREATED',
      entityType: 'UnitOfMeasure',
      entityId: unit.id,
      metadata: { code: unit.code, name: unit.name }
    });

    return unit;
  }

  listProductCategories(context: TenantContext) {
    return this.prisma.productCategory.findMany({
      where: { tenantId: context.tenantId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }]
    });
  }

  async createProductCategory(context: TenantContext, dto: CreateProductCategoryDto) {
    const category = await this.prisma.productCategory.create({
      data: {
        tenantId: context.tenantId,
        name: dto.name,
        code: dto.code?.toUpperCase()
      }
    });

    await this.audit.record(context, {
      action: 'PRODUCT_CATEGORY_CREATED',
      entityType: 'ProductCategory',
      entityId: category.id,
      metadata: { code: category.code, name: category.name }
    });

    return category;
  }

  listProducts(context: TenantContext) {
    return this.prisma.product.findMany({
      where: { tenantId: context.tenantId },
      include: {
        category: true,
        baseUnit: true
      },
      orderBy: [{ isActive: 'desc' }, { sku: 'asc' }]
    });
  }

  async createProduct(context: TenantContext, dto: CreateProductDto) {
    if (dto.categoryId) {
      await this.assertCategory(context, dto.categoryId);
    }

    await this.assertUnit(context, dto.baseUnitId);

    const product = await this.prisma.product.create({
      data: {
        tenantId: context.tenantId,
        sku: dto.sku.toUpperCase(),
        name: dto.name,
        categoryId: dto.categoryId,
        baseUnitId: dto.baseUnitId,
        productType: dto.productType ?? 'STOCKED',
        sellingPriceMinor: dto.sellingPriceMinor,
        currencyCode: dto.currencyCode ?? 'NGN',
        reorderLevel: dto.reorderLevel ?? 0
      },
      include: {
        category: true,
        baseUnit: true
      }
    });

    await this.audit.record(context, {
      action: 'PRODUCT_CREATED',
      entityType: 'Product',
      entityId: product.id,
      metadata: { sku: product.sku, name: product.name, productType: product.productType }
    });

    return product;
  }

  listCustomers(context: TenantContext) {
    return this.listPartners(context, ['CUSTOMER', 'BOTH']);
  }

  createCustomer(context: TenantContext, dto: CreatePartnerDto) {
    return this.createPartner(context, 'CUSTOMER', dto);
  }

  listSuppliers(context: TenantContext) {
    return this.listPartners(context, ['SUPPLIER', 'BOTH']);
  }

  createSupplier(context: TenantContext, dto: CreatePartnerDto) {
    return this.createPartner(context, 'SUPPLIER', dto);
  }

  private listPartners(context: TenantContext, partnerTypes: PartnerType[]) {
    return this.prisma.partner.findMany({
      where: {
        tenantId: context.tenantId,
        partnerType: { in: partnerTypes }
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }]
    });
  }

  private async createPartner(context: TenantContext, partnerType: PartnerType, dto: CreatePartnerDto) {
    const partner = await this.prisma.partner.create({
      data: {
        tenantId: context.tenantId,
        partnerType,
        name: dto.name,
        code: dto.code?.toUpperCase(),
        email: dto.email?.toLowerCase(),
        phone: dto.phone,
        taxIdentifier: dto.taxIdentifier,
        addressLine1: dto.addressLine1,
        city: dto.city,
        state: dto.state,
        countryCode: dto.countryCode ?? 'NG',
        currencyCode: dto.currencyCode ?? 'NGN',
        paymentTermsDays: dto.paymentTermsDays ?? 0
      }
    });

    await this.audit.record(context, {
      action: `${partnerType}_CREATED`,
      entityType: 'Partner',
      entityId: partner.id,
      metadata: { code: partner.code, name: partner.name, partnerType }
    });

    return partner;
  }

  private async assertCategory(context: TenantContext, categoryId: string) {
    const category = await this.prisma.productCategory.findFirst({
      where: { id: categoryId, tenantId: context.tenantId, isActive: true }
    });

    if (!category) {
      throw new NotFoundException('Product category not found for this tenant.');
    }
  }

  private async assertUnit(context: TenantContext, unitId: string) {
    const unit = await this.prisma.unitOfMeasure.findFirst({
      where: { id: unitId, tenantId: context.tenantId, isActive: true }
    });

    if (!unit) {
      throw new NotFoundException('Unit of measure not found for this tenant.');
    }
  }
}
