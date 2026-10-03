import { Injectable } from '@nestjs/common';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;

@Injectable()
export class PasswordService {
  async hashPassword(password: string) {
    const salt = randomBytes(16);
    const derivedKey = (await scrypt(password, salt, KEY_LENGTH)) as Buffer;

    return ['scrypt', 'v1', salt.toString('hex'), derivedKey.toString('hex')].join(':');
  }

  async verifyPassword(password: string, storedHash: string) {
    const [algorithm, version, saltHex, keyHex] = storedHash.split(':');

    if (algorithm !== 'scrypt' || version !== 'v1' || !saltHex || !keyHex) {
      return false;
    }

    const expected = Buffer.from(keyHex, 'hex');
    const actual = (await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length)) as Buffer;

    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}
