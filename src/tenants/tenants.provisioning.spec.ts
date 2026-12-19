import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProvisionTenantDto } from './dto/provision-tenant.dto';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';

const provisioningToken = 'test-only-provisioning-token-at-least-32-chars';
const tenant = { tenantName: 'Example', tenantSlug: 'example' } as ProvisionTenantDto;

describe('tenant provisioning access', () => {
  const provisionTenant = jest.fn().mockResolvedValue({ tenant: { id: 'tenant-1' } });
  const controller = new TenantsController(
    { provisionTenant } as unknown as TenantsService,
    {
      get: (key: string) => ({
        NODE_ENV: 'production',
        TENANT_PROVISIONING_TOKEN: provisioningToken,
      })[key],
    } as unknown as ConfigService,
  );

  beforeEach(() => provisionTenant.mockClear());
  it('requires an explicit provisioning token in development too', () => {
    const unsecured = new TenantsController({ provisionTenant } as unknown as TenantsService,
      {get: () => undefined} as unknown as ConfigService);
    expect(() => unsecured.provisionTenant(tenant)).toThrow(UnauthorizedException);
    expect(provisionTenant).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated workspace creation without touching the database', () => {
    expect(() => controller.provisionTenant(tenant)).toThrow(UnauthorizedException);
    expect(() => controller.provisionTenant(tenant, 'wrong-token')).toThrow(UnauthorizedException);
    expect(provisionTenant).not.toHaveBeenCalled();
  });

  it('allows a correctly authorized workspace creation', async () => {
    await expect(controller.provisionTenant(tenant, provisioningToken)).resolves.toEqual({
      tenant: { id: 'tenant-1' },
    });
    expect(provisionTenant).toHaveBeenCalledWith(tenant);
  });
});

describe('tenant administrator identity', () => {
  it('rejects an existing email before hashing or creating a tenant', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'existing-user' });
    const transaction = jest.fn();
    const hashPassword = jest.fn();
    const service = new TenantsService(
      { user: { findUnique }, $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      { hashPassword } as unknown as PasswordService,
    );

    await expect(service.provisionTenant({
      ...tenant,
      adminEmail: 'Existing@Example.com',
      adminPassword: 'example-password',
    })).rejects.toBeInstanceOf(ConflictException);
    expect(findUnique).toHaveBeenCalledWith({
      where: { email: 'existing@example.com' },
      select: { id: true },
    });
    expect(hashPassword).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
});
