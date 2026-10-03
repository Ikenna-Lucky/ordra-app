import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';

const TOKEN_PREFIX = 'ordra_';

@Injectable()
export class SessionTokenService {
  createToken() {
    return `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  }

  hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  bearerToken(authorizationHeader: string | undefined) {
    if (!authorizationHeader?.startsWith('Bearer ')) {
      return null;
    }

    const token = authorizationHeader.slice('Bearer '.length).trim();
    return token.length > TOKEN_PREFIX.length ? token : null;
  }
}
