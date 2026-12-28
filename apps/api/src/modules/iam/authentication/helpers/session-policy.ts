import { UnauthorizedException } from '@nestjs/common';

import type { SessionWithUserStanding } from '../../../../infrastructure/persistence/iam/session.repository';
import { isInGoodStanding } from './account-standing';

export const ACCESS_TOKEN_ALGORITHM = 'HS256';

export interface AccessTokenClaims {
  sub: string; // userId
  sid: string; // sessionId
  jti: string; // token id
  roles: string[];
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

export interface SessionIdentity {
  userId: string;
  sessionId: string;
  jti: string;
}

export function isIdentifier(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

// Called after signature, issuer and audience verification on both transports.
// The JWT libraries validate expiration when present. Our tokens require it.
export function assertAccessTokenClaims(claims: AccessTokenClaims): void {
  if (
    !claims ||
    !isIdentifier(claims.sub) ||
    !isIdentifier(claims.sid) ||
    !isIdentifier(claims.jti) ||
    !Array.isArray(claims.roles) ||
    !claims.roles.every(isIdentifier) ||
    !Number.isSafeInteger(claims.iat) ||
    !Number.isSafeInteger(claims.exp) ||
    !Number.isSafeInteger(claims.exp * 1000) ||
    claims.exp <= claims.iat ||
    claims.exp * 1000 <= Date.now()
  ) {
    throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
  }
}

// A refresh and an access check must agree on the latest session snapshot.
export function isActiveSession(
  session: Omit<SessionWithUserStanding, 'clientKind'> | null,
  expected: SessionIdentity,
): boolean {
  return (
    session != null &&
    session.id === expected.sessionId &&
    session.userId === expected.userId &&
    session.user?.id === expected.userId &&
    session.currentJti === expected.jti &&
    session.revokedAt === null &&
    session.expiresAt instanceof Date &&
    session.expiresAt.getTime() > Date.now() &&
    isInGoodStanding(session.user)
  );
}
