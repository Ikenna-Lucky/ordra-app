import { SetMetadata } from '@nestjs/common';

export const ALL_LOCATIONS_KEY = 'ordra:all-locations';
export const RequireAllLocations = () => SetMetadata(ALL_LOCATIONS_KEY, true);
export const AllowScopedLocations = () => SetMetadata(ALL_LOCATIONS_KEY, false);
