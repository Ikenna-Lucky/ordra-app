import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessRequestsService } from './access-requests.service';
import { PrismaService } from '../database/prisma.service';
import { ConfigService } from '@nestjs/config';
import { TenantsService } from '../tenants/tenants.service';
import { PasswordService } from '../auth/password.service';
describe('AccessRequestsService', () => {
  const dto = {
    company: 'Example Trading',
    email: 'owner@example.test',
    market: 'US',
    locations: 'ONE',
    stockSetup: 'SINGLE',
    firstWorkflow: 'SALES',
  };
  function setup() {
    const tx = {
      accessRequest: {
        create: jest.fn().mockResolvedValue({ id: 'request' }),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      onboardingEmail: { create: jest.fn() },
      user: { update: jest.fn() },
      auditEvent: { create: jest.fn() },
    };
    const prisma = {
      ...tx,
      $transaction: jest.fn((callback: (value: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    };
    const passwords = { hashPassword: jest.fn().mockResolvedValue('hashed-password') };
    const service = new AccessRequestsService(
      prisma as unknown as PrismaService,
      { get: jest.fn().mockReturnValue('review@example.test') } as unknown as ConfigService,
      {} as TenantsService,
      passwords as unknown as PasswordService,
    );
    return { service, tx, prisma };
  }
  it('stores a request and review-email intent in one transaction', async () => {
    const { service, tx } = setup();
    await service.create(dto);
    expect(tx.accessRequest.create).toHaveBeenCalledWith({ data: dto });
    expect(tx.onboardingEmail.create).toHaveBeenCalled();
  });
  it('does not expose duplicate email addresses or enqueue duplicate email', async () => {
    const { service, tx } = setup();
    tx.accessRequest.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '6' }),
    );
    await expect(service.create(dto)).resolves.toHaveProperty('message');
    expect(tx.onboardingEmail.create).not.toHaveBeenCalled();
  });
  it('does not report success when storage fails', async () => {
    const { service, tx } = setup();
    tx.accessRequest.create.mockRejectedValue(new Error('database unavailable'));
    await expect(service.create(dto)).rejects.toThrow();
  });
  it('rejects expired invitations before changing a password', async () => {
    const { service, tx } = setup();
    tx.accessRequest.findUnique.mockResolvedValue({
      id: 'r',
      ownerUserId: 'u',
      invitationExpiresAt: new Date(0),
    });
    await expect(
      service.accept({ token: 'a'.repeat(64), password: 'a-long-password' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('prevents concurrent reuse of an invitation', async () => {
    const { service, tx } = setup();
    tx.accessRequest.findUnique.mockResolvedValue({
      id: 'r',
      ownerUserId: 'u',
      invitationExpiresAt: new Date(Date.now() + 10000),
    });
    tx.accessRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.accept({ token: 'a'.repeat(64), password: 'a-long-password' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('accepts an invitation once and records an audit event', async () => {
    const { service, tx } = setup();
    tx.accessRequest.findUnique.mockResolvedValue({
      id: 'r',
      ownerUserId: 'u',
      tenantId: 't',
      invitationExpiresAt: new Date(Date.now() + 10000),
    });
    tx.accessRequest.updateMany.mockResolvedValue({ count: 1 });
    await service.accept({ token: 'a'.repeat(64), password: 'a-long-password' });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u' },
      data: { passwordHash: 'hashed-password' },
    });
    expect(tx.auditEvent.create).toHaveBeenCalled();
  });
  it('rejects approval of a previously reviewed request', async () => {
    const { service, tx } = setup();
    tx.accessRequest.findUnique.mockResolvedValue({ status: 'APPROVED' });
    await expect(
      service.approve('r', { tenantSlug: 'test', ownerName: 'Owner', countryCode: 'US' }, 'op'),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
