import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';

const TOKEN_PREFIX = 'ordra_';

@Injectable()
export class SessionTokenService {
  createToken(prefix = TOKEN_PREFIX) {
    return `${this.normalizedPrefix(prefix)}${randomBytes(32).toString('base64url')}`;
  }

  hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  bearerToken(authorizationHeader: string | undefined, prefix = TOKEN_PREFIX) {
    if (!authorizationHeader?.startsWith('Bearer ')) {
      return null;
    }

    const token = authorizationHeader.slice('Bearer '.length).trim();
    const normalizedPrefix = this.normalizedPrefix(prefix);
    return token.startsWith(normalizedPrefix) && token.length > normalizedPrefix.length
      ? token
      : null;
  }

  private normalizedPrefix(prefix: string) {
    return prefix.endsWith('_') ? prefix : `${prefix}_`;
  }
}
