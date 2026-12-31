import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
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
import { MasterDataService } from './master-data.service';

@UseGuards(AccessGuard)
@Controller('master-data')
export class MasterDataController {
  constructor(private readonly masterData: MasterDataService) {}

  @Get('units')
  @RequirePermission('master_data.read')
  listUnits(@Req() request: Request) {
    return this.masterData.listUnits(tenantContextFromRequest(request));
  }

  @Post('units')
  @RequirePermission('master_data.manage')
  createUnit(@Req() request: Request, @Body() dto: CreateUnitDto) {
    return this.masterData.createUnit(tenantContextFromRequest(request), dto);
  }

  @Get('product-categories')
  @RequirePermission('master_data.read')
  listProductCategories(@Req() request: Request) {
    return this.masterData.listProductCategories(tenantContextFromRequest(request));
  }

  @Post('product-categories')
  @RequirePermission('master_data.manage')
  createProductCategory(@Req() request: Request, @Body() dto: CreateProductCategoryDto) {
    return this.masterData.createProductCategory(tenantContextFromRequest(request), dto);
  }

  @Get('products')
  @RequirePermission('master_data.read')
  listProducts(@Req() request: Request) {
    return this.masterData.listProducts(tenantContextFromRequest(request));
  }

  @Post('products')
  @RequirePermission('master_data.manage')
  createProduct(@Req() request: Request, @Body() dto: CreateProductDto) {
    return this.masterData.createProduct(tenantContextFromRequest(request), dto);
  }

  @Patch('products/:productId')
  @RequirePermission('master_data.manage')
  updateProduct(
    @Req() request: Request,
    @Param('productId') productId: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.masterData.updateProduct(tenantContextFromRequest(request), productId, dto);
  }

  @Patch('products/:productId/deactivate')
  @RequirePermission('master_data.manage')
  deactivateProduct(@Req() request: Request, @Param('productId') productId: string) {
    return this.masterData.deactivateProduct(tenantContextFromRequest(request), productId);
  }

  @Get('customers')
  @RequirePermission('master_data.read')
  listCustomers(@Req() request: Request) {
    return this.masterData.listCustomers(tenantContextFromRequest(request));
  }

  @Post('customers')
  @RequirePermission('master_data.manage')
  createCustomer(@Req() request: Request, @Body() dto: CreatePartnerDto) {
    return this.masterData.createCustomer(tenantContextFromRequest(request), dto);
  }

  @Patch('customers/:customerId')
  @RequirePermission('master_data.manage')
  updateCustomer(
    @Req() request: Request,
    @Param('customerId') customerId: string,
    @Body() dto: UpdatePartnerDto,
  ) {
    return this.masterData.updateCustomer(tenantContextFromRequest(request), customerId, dto);
  }

  @Patch('customers/:customerId/deactivate')
  @RequirePermission('master_data.manage')
  deactivateCustomer(@Req() request: Request, @Param('customerId') customerId: string) {
    return this.masterData.deactivateCustomer(tenantContextFromRequest(request), customerId);
  }

  @Get('suppliers')
  @RequirePermission('master_data.read')
  listSuppliers(@Req() request: Request) {
    return this.masterData.listSuppliers(tenantContextFromRequest(request));
  }

  @Post('suppliers')
  @RequirePermission('master_data.manage')
  createSupplier(@Req() request: Request, @Body() dto: CreatePartnerDto) {
    return this.masterData.createSupplier(tenantContextFromRequest(request), dto);
  }

  @Patch('suppliers/:supplierId')
  @RequirePermission('master_data.manage')
  updateSupplier(
    @Req() request: Request,
    @Param('supplierId') supplierId: string,
    @Body() dto: UpdatePartnerDto,
  ) {
    return this.masterData.updateSupplier(tenantContextFromRequest(request), supplierId, dto);
  }

  @Patch('suppliers/:supplierId/deactivate')
  @RequirePermission('master_data.manage')
  deactivateSupplier(@Req() request: Request, @Param('supplierId') supplierId: string) {
    return this.masterData.deactivateSupplier(tenantContextFromRequest(request), supplierId);
  }

  @Get('chart-accounts')
  @RequirePermission('master_data.read')
  listChartAccounts(@Req() request: Request) {
    return this.masterData.listChartAccounts(tenantContextFromRequest(request));
  }

  @Post('chart-accounts')
  @RequirePermission('master_data.manage')
  createChartAccount(@Req() request: Request, @Body() dto: CreateChartAccountDto) {
    return this.masterData.createChartAccount(tenantContextFromRequest(request), dto);
  }

  @Get('tax-codes')
  @RequirePermission('master_data.read')
  listTaxCodes(@Req() request: Request) {
    return this.masterData.listTaxCodes(tenantContextFromRequest(request));
  }

  @Post('tax-codes')
  @RequirePermission('master_data.manage')
  createTaxCode(@Req() request: Request, @Body() dto: CreateTaxCodeDto) {
    return this.masterData.createTaxCode(tenantContextFromRequest(request), dto);
  }

  @Patch('tax-codes/:taxCodeId')
  @RequirePermission('master_data.manage')
  updateTaxCode(
    @Req() request: Request,
    @Param('taxCodeId') taxCodeId: string,
    @Body() dto: UpdateTaxCodeDto,
  ) {
    return this.masterData.updateTaxCode(tenantContextFromRequest(request), taxCodeId, dto);
  }

  @Get('bank-accounts')
  @RequirePermission('master_data.read')
  listBankAccounts(@Req() request: Request) {
    return this.masterData.listBankAccounts(tenantContextFromRequest(request));
  }

  @Post('bank-accounts')
  @RequirePermission('master_data.manage')
  createBankAccount(@Req() request: Request, @Body() dto: CreateBankAccountDto) {
    return this.masterData.createBankAccount(tenantContextFromRequest(request), dto);
  }

  @Get('price-lists')
  @RequirePermission('master_data.read')
  listPriceLists(@Req() request: Request) {
    return this.masterData.listPriceLists(tenantContextFromRequest(request));
  }

  @Post('price-lists')
  @RequirePermission('master_data.manage')
  createPriceList(@Req() request: Request, @Body() dto: CreatePriceListDto) {
    return this.masterData.createPriceList(tenantContextFromRequest(request), dto);
  }

  @Post('price-lists/:priceListId/items')
  @RequirePermission('master_data.manage')
  createPriceListItem(
    @Req() request: Request,
    @Param('priceListId') priceListId: string,
    @Body() dto: CreatePriceListItemDto,
  ) {
    return this.masterData.createPriceListItem(tenantContextFromRequest(request), priceListId, dto);
  }
}
