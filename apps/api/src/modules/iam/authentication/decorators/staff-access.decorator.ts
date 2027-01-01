import { SetMetadata } from '@nestjs/common';

export const STAFF_ACCESS_KEY = 'iam:staff-access';
/** Marks the session lifecycle and isolated staff work routes. Work still requires a live grant. */
export const StaffAccess = () => SetMetadata(STAFF_ACCESS_KEY, true);
