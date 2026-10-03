import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AccessGuard } from '../access/access.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { tenantContextFromRequest } from '../tenancy/request-context';
import { CreatePartnerDto } from './dto/create-partner.dto';
import { CreateProductCategoryDto } from './dto/create-product-category.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { CreateUnitDto } from './dto/create-unit.dto';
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
}
