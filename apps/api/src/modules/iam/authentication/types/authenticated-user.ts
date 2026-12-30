import type { ClientKind } from '@homeservicemarketplace/database';

// Shape attached to `req.user` after a successful JwtAuthGuard. Intentionally
// minimal: anything business-domain stays in the service layer.
export interface AuthenticatedUser {
  id: string;
  sessionId: string;
  jti: string;
  roles: string[];
  /** Retrieved from the authenticated session, never inferred from request headers. */
  clientKind?: ClientKind;
  /** Verified JWT expiry for session refresh hints and delayed write checks. */
  accessExpiresAtSeconds?: number;
}

// 'cookie' when token came from hsm_at, 'header' when from Authorization.
export type AuthTransport = 'cookie' | 'header';
