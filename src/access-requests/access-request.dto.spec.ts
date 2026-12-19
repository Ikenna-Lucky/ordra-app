import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateAccessRequestDto, AcceptInvitationDto } from './access-request.dto';
describe('Access request input', () => {
  const valid = {
    company: 'Example Company',
    email: ' Owner@Example.test ',
    market: 'US',
    locations: 'ONE',
    stockSetup: 'SINGLE',
    firstWorkflow: 'SALES',
  };
  it('normalizes the contact email', async () => {
    const dto = plainToInstance(CreateAccessRequestDto, valid);
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.email).toBe('owner@example.test');
  });
  it('rejects unsupported form options and empty companies', async () => {
    expect(
      (
        await validate(
          plainToInstance(CreateAccessRequestDto, { ...valid, market: 'INVALID', company: ' ' }),
        )
      ).length,
    ).toBeGreaterThan(0);
  });
  it('accepts the shorter request form and trims the owner name', async () => {
    const dto = plainToInstance(CreateAccessRequestDto, {
      company: 'Example Company',
      email: 'owner@example.test',
      market: 'US',
      locations: 'ONE',
      ownerName: '  Ada Okafor  ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.ownerName).toBe('Ada Okafor');
    expect(dto.stockSetup).toBeUndefined();
    expect(dto.firstWorkflow).toBeUndefined();
  });
  it('rejects an empty owner name when supplied', async () => {
    expect(
      (await validate(plainToInstance(CreateAccessRequestDto, { ...valid, ownerName: ' ' }))).some(
        (error) => error.property === 'ownerName',
      ),
    ).toBe(true);
  });
  it('rejects short passwords and malformed invitation tokens', async () => {
    expect(
      (await validate(plainToInstance(AcceptInvitationDto, { token: 'bad', password: 'short' })))
        .length,
    ).toBe(2);
  });
});
