import { BadRequestException, ConflictException } from '@nestjs/common';

export function assertOrderVersion(version: number, expectedVersion: number) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1 || expectedVersion > 2147483646) {
    throw new BadRequestException('A valid expectedVersion is required.');
  }
  if (version !== expectedVersion) throw orderChanged();
}

export function orderChanged() {
  return new ConflictException(
    'This order has changed. Reload it and review the latest version before trying again.',
  );
}
