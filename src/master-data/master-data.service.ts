import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PartnerType, TaxType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { assertBaseCurrencyOnlyCurrency } from '../common/currency-policy';
import { PrismaService } from '../database/prisma.service';
import { TenantContext } from '../tenancy/tenancy.service';
import { CreateBankAccountDto } from './dto/create-bank-account.dto';
import { CreateChartAccountDto } from './dto/create-chart-account.dto';
import { CreatePartnerDto } from './dto/create-partner.dto';
import { CreatePriceListItemDto } from './dto/create-price-list-item.dto';
import { CreatePriceListDto } from './dto/create-price-list.dto';
import { CreateProductCategoryDto } from './dto/create-product-category.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { CreateTaxCodeDto } from './dto/create-tax-code.dto';
import { CreateUnitDto } from './dto/create-unit.dto';
import { UpdatePartnerDto } from './dto/update-partner.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { UpdateTaxCodeDto } from './dto/update-tax-code.dto';

@Injectable()
export class MasterDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  listUnits(context: TenantContext) {
    return this.prisma.unitOfMeasure.findMany({
      where: { tenantId: context.tenantId },
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
    });
  }

  async createUnit(context: TenantContext, dto: CreateUnitDto) {
    const unit = await this.prisma.unitOfMeasure.create({
      data: {
        tenantId: context.tenantId,
        code: dto.code.toUpperCase(),
        name: dto.name,
        baseDimension: dto.baseDimension ?? 'count',
      },
    });

    await this.audit.record(context, {
      action: 'UNIT_CREATED',
      entityType: 'UnitOfMeasure',
      entityId: unit.id,
      metadata: { code: unit.code, name: unit.name },
    });

    return unit;
  }

  listProductCategories(context: TenantContext) {
    return this.prisma.productCategory.findMany({
      where: { tenantId: context.tenantId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async createProductCategory(context: TenantContext, dto: CreateProductCategoryDto) {
    const category = await this.prisma.productCategory.create({
      data: {
        tenantId: context.tenantId,
        name: dto.name,
        code: dto.code?.toUpperCase(),
      },
    });

    await this.audit.record(context, {
      action: 'PRODUCT_CATEGORY_CREATED',
      entityType: 'ProductCategory',
      entityId: category.id,
      metadata: { code: category.code, name: category.name },
    });

    return category;
  }

  listProducts(context: TenantContext) {
    return this.prisma.product.findMany({
      where: { tenantId: context.tenantId },
      include: {
        category: true,
        baseUnit: true,
      },
      orderBy: [{ isActive: 'desc' }, { sku: 'asc' }],
    });
  }

  async createProduct(context: TenantContext, dto: CreateProductDto) {
    if (dto.categoryId) {
      await this.assertCategory(context, dto.categoryId);
    }

    await this.assertUnit(context, dto.baseUnitId);
    const currencyCode = await this.tenantTransactionCurrency(context, dto.currencyCode);

    const product = await this.prisma.product.create({
      data: {
        tenantId: context.tenantId,
        sku: dto.sku.toUpperCase(),
        name: dto.name,
        categoryId: dto.categoryId,
        baseUnitId: dto.baseUnitId,
        productType: dto.productType ?? 'STOCKED',
        sellingPriceMinor: dto.sellingPriceMinor,
        currencyCode,
        reorderLevel: dto.reorderLevel ?? 0,
      },
      include: {
        category: true,
        baseUnit: true,
      },
    });

    await this.audit.record(context, {
      action: 'PRODUCT_CREATED',
      entityType: 'Product',
      entityId: product.id,
      metadata: { sku: product.sku, name: product.name, productType: product.productType },
    });

    return product;
  }

  async updateProduct(context: TenantContext, productId: string, dto: UpdateProductDto) {
    await this.assertProductBelongsToTenant(context, productId);

    if (dto.categoryId) {
      await this.assertCategory(context, dto.categoryId);
    }

    if (dto.baseUnitId) {
      await this.assertUnit(context, dto.baseUnitId);
    }

    const currencyCode = dto.currencyCode
      ? await this.tenantTransactionCurrency(context, dto.currencyCode)
      : undefined;

    const product = await this.prisma.product.update({
      where: { id: productId },
      data: {
        sku: dto.sku?.toUpperCase(),
        name: dto.name,
        categoryId: dto.categoryId,
        baseUnitId: dto.baseUnitId,
        productType: dto.productType,
        sellingPriceMinor: dto.sellingPriceMinor,
        currencyCode,
        reorderLevel: dto.reorderLevel,
      },
      include: {
        category: true,
        baseUnit: true,
      },
    });

    await this.audit.record(context, {
      action: 'PRODUCT_UPDATED',
      entityType: 'Product',
      entityId: product.id,
      metadata: { sku: product.sku, name: product.name, productType: product.productType },
    });

    return product;
  }

  async deactivateProduct(context: TenantContext, productId: string) {
    await this.assertProductBelongsToTenant(context, productId);

    const product = await this.prisma.product.update({
      where: { id: productId },
      data: { isActive: false },
      include: {
        category: true,
        baseUnit: true,
      },
    });

    await this.audit.record(context, {
      action: 'PRODUCT_DEACTIVATED',
      entityType: 'Product',
      entityId: product.id,
      metadata: { sku: product.sku, name: product.name },
    });

    return product;
  }

  listCustomers(context: TenantContext) {
    return this.listPartners(context, ['CUSTOMER', 'BOTH']);
  }

  createCustomer(context: TenantContext, dto: CreatePartnerDto) {
    return this.createPartner(context, 'CUSTOMER', dto);
  }

  updateCustomer(context: TenantContext, customerId: string, dto: UpdatePartnerDto) {
    return this.updatePartner(context, customerId, ['CUSTOMER', 'BOTH'], 'CUSTOMER_UPDATED', dto);
  }

  deactivateCustomer(context: TenantContext, customerId: string) {
    return this.deactivatePartner(
      context,
      customerId,
      ['CUSTOMER', 'BOTH'],
      'CUSTOMER_DEACTIVATED',
    );
  }

  listSuppliers(context: TenantContext) {
    return this.listPartners(context, ['SUPPLIER', 'BOTH']);
  }

  createSupplier(context: TenantContext, dto: CreatePartnerDto) {
    return this.createPartner(context, 'SUPPLIER', dto);
  }

  updateSupplier(context: TenantContext, supplierId: string, dto: UpdatePartnerDto) {
    return this.updatePartner(context, supplierId, ['SUPPLIER', 'BOTH'], 'SUPPLIER_UPDATED', dto);
  }

  deactivateSupplier(context: TenantContext, supplierId: string) {
    return this.deactivatePartner(
      context,
      supplierId,
      ['SUPPLIER', 'BOTH'],
      'SUPPLIER_DEACTIVATED',
    );
  }

  listChartAccounts(context: TenantContext) {
    return this.prisma.chartAccount.findMany({
      where: { tenantId: context.tenantId },
      include: { parent: true },
      orderBy: [{ accountType: 'asc' }, { code: 'asc' }],
    });
  }

  async createChartAccount(context: TenantContext, dto: CreateChartAccountDto) {
    if (dto.parentId) {
      await this.assertChartAccount(context, dto.parentId);
    }

    const account = await this.prisma.chartAccount.create({
      data: {
        tenantId: context.tenantId,
        code: dto.code.toUpperCase(),
        name: dto.name,
        accountType: dto.accountType,
        parentId: dto.parentId,
        isPosting: dto.isPosting ?? true,
      },
    });

    await this.audit.record(context, {
      action: 'CHART_ACCOUNT_CREATED',
      entityType: 'ChartAccount',
      entityId: account.id,
      metadata: { code: account.code, name: account.name, accountType: account.accountType },
    });

    return account;
  }

  listTaxCodes(context: TenantContext) {
    return this.prisma.taxCode.findMany({
      where: { tenantId: context.tenantId },
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
    });
  }

  async createTaxCode(context: TenantContext, dto: CreateTaxCodeDto) {
    const effectiveFrom = new Date(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : undefined;

    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw new BadRequestException('effectiveTo cannot be before effectiveFrom.');
    }

    if (dto.taxType === TaxType.EXEMPT ? dto.ratePercent : dto.ratePercent === undefined) {
      throw new BadRequestException('Enter the tax rate. An exempt code has no rate.');
    }

    const taxCode = await this.prisma.taxCode.create({
      data: {
        tenantId: context.tenantId,
        code: dto.code.toUpperCase(),
        name: dto.name,
        taxType: dto.taxType,
        ratePercent: dto.ratePercent,
        effectiveFrom,
        effectiveTo,
      },
    });

    await this.audit.record(context, {
      action: 'TAX_CODE_CREATED',
      entityType: 'TaxCode',
      entityId: taxCode.id,
      metadata: {
        code: taxCode.code,
        taxType: taxCode.taxType,
        ratePercent: taxCode.ratePercent?.toString(),
      },
    });

    return taxCode;
  }

  // The rate itself never changes, so older orders can always be explained.
  async updateTaxCode(context: TenantContext, taxCodeId: string, dto: UpdateTaxCodeDto) {
    const existing = await this.prisma.taxCode.findFirst({
      where: { id: taxCodeId, tenantId: context.tenantId },
    });
    if (!existing) throw new NotFoundException('Tax code not found for this tenant.');

    const taxCode = await this.prisma.taxCode.update({
      where: { id: existing.id },
      data: { isActive: dto.isActive },
    });

    await this.audit.record(context, {
      action: 'TAX_CODE_UPDATED',
      entityType: 'TaxCode',
      entityId: taxCode.id,
      metadata: { code: taxCode.code, isActive: taxCode.isActive },
    });

    return taxCode;
  }

  listBankAccounts(context: TenantContext) {
    return this.prisma.bankAccount.findMany({
      where: { tenantId: context.tenantId },
      include: { ledgerAccount: true },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async createBankAccount(context: TenantContext, dto: CreateBankAccountDto) {
    if (dto.ledgerAccountId) {
      await this.assertChartAccount(context, dto.ledgerAccountId);
    }

    const currencyCode = await this.tenantTransactionCurrency(context, dto.currencyCode);

    const bankAccount = await this.prisma.bankAccount.create({
      data: {
        tenantId: context.tenantId,
        name: dto.name,
        bankName: dto.bankName,
        accountNumberMasked: dto.accountNumberMasked,
        currencyCode,
        ledgerAccountId: dto.ledgerAccountId,
      },
    });

    await this.audit.record(context, {
      action: 'BANK_ACCOUNT_CREATED',
      entityType: 'BankAccount',
      entityId: bankAccount.id,
      metadata: { name: bankAccount.name, bankName: bankAccount.bankName },
    });

    return bankAccount;
  }

  listPriceLists(context: TenantContext) {
    return this.prisma.priceList.findMany({
      where: { tenantId: context.tenantId },
      include: { items: { include: { product: true } } },
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
    });
  }

  async createPriceList(context: TenantContext, dto: CreatePriceListDto) {
    const currencyCode = await this.tenantTransactionCurrency(context, dto.currencyCode);

    const priceList = await this.prisma.priceList.create({
      data: {
        tenantId: context.tenantId,
        name: dto.name,
        code: dto.code.toUpperCase(),
        currencyCode,
        isDefault: dto.isDefault ?? false,
      },
    });

    await this.audit.record(context, {
      action: 'PRICE_LIST_CREATED',
      entityType: 'PriceList',
      entityId: priceList.id,
      metadata: { code: priceList.code, name: priceList.name, isDefault: priceList.isDefault },
    });

    return priceList;
  }

  async createPriceListItem(
    context: TenantContext,
    priceListId: string,
    dto: CreatePriceListItemDto,
  ) {
    await this.assertPriceList(context, priceListId);
    await this.assertProduct(context, dto.productId);

    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : undefined;

    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw new BadRequestException('effectiveTo cannot be before effectiveFrom.');
    }

    const item = await this.prisma.priceListItem.create({
      data: {
        tenantId: context.tenantId,
        priceListId,
        productId: dto.productId,
        unitPriceMinor: dto.unitPriceMinor,
        effectiveFrom,
        effectiveTo,
      },
      include: { product: true, priceList: true },
    });

    await this.audit.record(context, {
      action: 'PRICE_LIST_ITEM_CREATED',
      entityType: 'PriceListItem',
      entityId: item.id,
      metadata: {
        priceListId,
        productId: dto.productId,
        unitPriceMinor: dto.unitPriceMinor,
      },
    });

    return item;
  }

  private listPartners(context: TenantContext, partnerTypes: PartnerType[]) {
    return this.prisma.partner.findMany({
      where: {
        tenantId: context.tenantId,
        partnerType: { in: partnerTypes },
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  private async createPartner(
    context: TenantContext,
    partnerType: PartnerType,
    dto: CreatePartnerDto,
  ) {
    const currencyCode = await this.tenantTransactionCurrency(context, dto.currencyCode);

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
        countryCode: dto.countryCode ?? (await this.tenantCountryCode(context)),
        currencyCode,
        paymentTermsDays: dto.paymentTermsDays ?? 0,
      },
    });

    await this.audit.record(context, {
      action: `${partnerType}_CREATED`,
      entityType: 'Partner',
      entityId: partner.id,
      metadata: { code: partner.code, name: partner.name, partnerType },
    });

    return partner;
  }

  private async updatePartner(
    context: TenantContext,
    partnerId: string,
    partnerTypes: PartnerType[],
    auditAction: string,
    dto: UpdatePartnerDto,
  ) {
    await this.assertPartner(context, partnerId, partnerTypes);
    const currencyCode = dto.currencyCode
      ? await this.tenantTransactionCurrency(context, dto.currencyCode)
      : undefined;

    const partner = await this.prisma.partner.update({
      where: { id: partnerId },
      data: {
        name: dto.name,
        code: dto.code?.toUpperCase(),
        email: dto.email?.toLowerCase(),
        phone: dto.phone,
        taxIdentifier: dto.taxIdentifier,
        addressLine1: dto.addressLine1,
        city: dto.city,
        state: dto.state,
        countryCode: dto.countryCode?.toUpperCase(),
        currencyCode,
        paymentTermsDays: dto.paymentTermsDays,
      },
    });

    await this.audit.record(context, {
      action: auditAction,
      entityType: 'Partner',
      entityId: partner.id,
      metadata: { code: partner.code, name: partner.name, partnerType: partner.partnerType },
    });

    return partner;
  }

  private async deactivatePartner(
    context: TenantContext,
    partnerId: string,
    partnerTypes: PartnerType[],
    auditAction: string,
  ) {
    await this.assertPartner(context, partnerId, partnerTypes);

    const partner = await this.prisma.partner.update({
      where: { id: partnerId },
      data: { isActive: false },
    });

    await this.audit.record(context, {
      action: auditAction,
      entityType: 'Partner',
      entityId: partner.id,
      metadata: { code: partner.code, name: partner.name, partnerType: partner.partnerType },
    });

    return partner;
  }

  private async assertCategory(context: TenantContext, categoryId: string) {
    const category = await this.prisma.productCategory.findFirst({
      where: { id: categoryId, tenantId: context.tenantId, isActive: true },
    });

    if (!category) {
      throw new NotFoundException('Product category not found for this tenant.');
    }
  }

  private async assertUnit(context: TenantContext, unitId: string) {
    const unit = await this.prisma.unitOfMeasure.findFirst({
      where: { id: unitId, tenantId: context.tenantId, isActive: true },
    });

    if (!unit) {
      throw new NotFoundException('Unit of measure not found for this tenant.');
    }
  }

  private async assertProduct(context: TenantContext, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, tenantId: context.tenantId, isActive: true },
    });

    if (!product) {
      throw new NotFoundException('Product not found for this tenant.');
    }
  }

  private async assertProductBelongsToTenant(context: TenantContext, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, tenantId: context.tenantId },
    });

    if (!product) {
      throw new NotFoundException('Product not found for this tenant.');
    }
  }

  private async assertPartner(
    context: TenantContext,
    partnerId: string,
    partnerTypes: PartnerType[],
  ) {
    const partner = await this.prisma.partner.findFirst({
      where: { id: partnerId, tenantId: context.tenantId, partnerType: { in: partnerTypes } },
    });

    if (!partner) {
      throw new NotFoundException('Partner not found for this tenant.');
    }
  }

  private async assertChartAccount(context: TenantContext, accountId: string) {
    const account = await this.prisma.chartAccount.findFirst({
      where: { id: accountId, tenantId: context.tenantId, isActive: true },
    });

    if (!account) {
      throw new NotFoundException('Chart account not found for this tenant.');
    }
  }

  private async assertPriceList(context: TenantContext, priceListId: string) {
    const priceList = await this.prisma.priceList.findFirst({
      where: { id: priceListId, tenantId: context.tenantId, isActive: true },
    });

    if (!priceList) {
      throw new NotFoundException('Price list not found for this tenant.');
    }
  }

  private async tenantBaseCurrency(context: TenantContext) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: context.tenantId },
      select: { baseCurrency: true },
    });

    return tenant?.baseCurrency ?? 'USD';
  }

  private async tenantTransactionCurrency(context: TenantContext, requestedCurrencyCode?: string) {
    const baseCurrency = await this.tenantBaseCurrency(context);

    return assertBaseCurrencyOnlyCurrency(requestedCurrencyCode ?? baseCurrency, baseCurrency);
  }

  private async tenantCountryCode(context: TenantContext) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: context.tenantId },
      select: { countryCode: true },
    });

    return tenant?.countryCode ?? 'NG';
  }
}
