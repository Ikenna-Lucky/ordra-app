import { PasswordService } from '../src/auth/password.service';
import { SessionTokenService } from '../src/auth/session-token.service';

describe('Auth security helpers', () => {
  it('hashes and verifies passwords without storing the raw password', async () => {
    const passwords = new PasswordService();
    const hash = await passwords.hashPassword('correct horse battery');

    expect(hash).toContain('scrypt:v1:');
    expect(hash).not.toContain('correct horse battery');
    await expect(passwords.verifyPassword('correct horse battery', hash)).resolves.toBe(true);
    await expect(passwords.verifyPassword('wrong password', hash)).resolves.toBe(false);
  });

  it('creates bearer tokens that can be hashed for storage', () => {
    const sessions = new SessionTokenService();
    const token = sessions.createToken();
    const tokenHash = sessions.hashToken(token);

    expect(token).toMatch(/^ordra_/);
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(sessions.bearerToken(`Bearer ${token}`)).toBe(token);
    expect(sessions.bearerToken(token)).toBeNull();
  });
});
