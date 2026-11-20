import { SetMetadata } from '@nestjs/common';

export const REQUIRE_IDEMPOTENCY = 'ordra.requireIdempotency';
export const RequireIdempotency = () => SetMetadata(REQUIRE_IDEMPOTENCY, true);
