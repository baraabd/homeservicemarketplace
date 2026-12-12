import { SetMetadata } from '@nestjs/common';

export const TECHNICAL_ACCESS_KEY = 'iam:technical-access';
/** Technical-only sessions are denied on every authenticated route without this marker. */
export const TechnicalAccess = () => SetMetadata(TECHNICAL_ACCESS_KEY, true);
