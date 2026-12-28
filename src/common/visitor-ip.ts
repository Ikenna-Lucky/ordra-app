import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Request } from 'express';

const hash = (value: string) => createHash('sha256').update(value).digest();

// Requests come through the website, so it sends the visitor's address with a shared secret.
export function visitorIp(request: Request) {
  const secret = process.env.GATEWAY_SECRET;
  const sentSecret = request.headers['x-ordra-gateway-secret'];
  const sentIp = request.headers['x-ordra-visitor-ip'];

  if (
    secret &&
    typeof sentSecret === 'string' &&
    timingSafeEqual(hash(sentSecret), hash(secret)) &&
    typeof sentIp === 'string' &&
    isIP(sentIp)
  ) {
    return sentIp;
  }
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}
