import type { AccountStatus } from '../enums/account-status';
import type { RoleName } from '../enums/role-name';

export interface MeResponse {
  id: string;
  publicCode?: string;
  /** Admin sessions only. Absent when primary administration is unconfigured. */
  isPrimaryAdmin?: boolean;
  email: string | null;
  phoneNumber?: string | null;
  phoneVerifiedAt?: string | null;
  firstName: string;
  lastName: string;
  status: AccountStatus;
  emailVerifiedAt: string | null;
  mfaEnabled: boolean;
  roles: RoleName[];
  /** Explicit administrative withdrawal, independent of legacy shared access. */
  customerRoleRevoked?: boolean;
}

/** Public session discovery returns no identity when credentials are absent. */
export type SessionStatusResponse = MeResponse | null;
