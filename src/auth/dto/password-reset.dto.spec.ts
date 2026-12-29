import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChangePasswordDto, ForgotPasswordDto, ResetPasswordDto } from './password-reset.dto';

describe('Password reset input', () => {
  const token = 'a'.repeat(64);

  it('cleans the email before looking for the account', async () => {
    const dto = plainToInstance(ForgotPasswordDto, { email: '  Owner@Company.com ' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.email).toBe('owner@company.com');
  });

  it.each([undefined, 'not-an-email', { contains: '@' }])('refuses the email %p', async (email) => {
    expect(await validate(plainToInstance(ForgotPasswordDto, { email }))).toHaveLength(1);
  });

  it.each([
    ['old', 'twelve-chars', 0],
    ['', 'twelve-chars', 1],
    [undefined, 'twelve-chars', 1],
    ['old', 'eleven-char', 1],
    ['old', 'a'.repeat(129), 1],
  ])('checks both passwords when changing it', async (currentPassword, newPassword, errors) => {
    const dto = plainToInstance(ChangePasswordDto, { currentPassword, newPassword });
    expect(await validate(dto)).toHaveLength(errors);
  });

  it.each([
    [token, 'twelve-chars', 0],
    [token, 'eleven-char', 1],
    [token, 'a'.repeat(129), 1],
    ['short', 'twelve-chars', 1],
    [undefined, 'twelve-chars', 1],
  ])('checks the link code and password length', async (code, password, errors) => {
    const dto = plainToInstance(ResetPasswordDto, { token: code, password });
    expect(await validate(dto)).toHaveLength(errors);
  });
});
