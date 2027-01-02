import { createHash, createHmac } from 'node:crypto';
import type { Request } from 'express';
import type { AppConfigService } from '../../config/app-config.service';
import { AppError } from '../../shared/errors/app-error';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';

export const REGISTER_ACTION = 'POST /v1/admin/passkeys/register/options';
export const CEREMONY_MS = 120_000;
export const APPROVAL_MS = 45_000;
export const ENROLLMENT_MS = 10 * 60_000;
export const MAX_KEYS = 5;
export const approvedKeySet = Symbol('owner-key-set');
export type OwnerRequest = Request & { user: AuthenticatedUser; [approvedKeySet]?: string };
export const invalid = () =>
  new AppError('OWNER_PASSKEY_INVALID', 'Passkey verification failed.', 403);
export const reauthenticate = () =>
  new AppError('OWNER_PASSKEY_REAUTH_REQUIRED', 'Recent sign-in required.', 403);
export const limitReached = () =>
  new AppError('OWNER_PASSKEY_LIMIT', 'Passkey limit reached.', 409);

export function digest(value: string) {
  return createHash('sha256').update(value).digest('base64url');
}

export function userHandle(userId: string) {
  return createHash('sha256')
    .update('bamrak:owner:v1:' + userId)
    .digest();
}

/** The RP comes only from the configured web app. Never trust a forwarded host,
 * a native shell, or an arbitrary origin allowed for other API traffic. */
export function relyingParty(config: AppConfigService, req: OwnerRequest) {
  const configured = config.get('FRONTEND_URL');
  if (!configured || req.user.clientKind !== 'WEB' || req.authTransport !== 'cookie')
    throw invalid();
  const url = new URL(configured);
  const local = !config.isProduction && url.hostname === 'localhost' && url.protocol === 'http:';
  const origin = req.header('origin');
  if (
    (!local && url.protocol !== 'https:') ||
    (origin !== url.origin && !(origin === undefined && req.method === 'GET'))
  )
    throw invalid();
  return { origin: url.origin, rpID: url.hostname };
}

/** Bind the original request, including the actual target and query. A keyed
 * digest avoids putting contact codes or other low-entropy values in the DB.
 * Preserve JSON order deliberately: a changed serialization requires fresh proof. */
export function bindDecision(req: Request, action: string, config: AppConfigService) {
  const data = [
    action,
    req.method,
    req.originalUrl,
    req.header('idempotency-key'),
    req.header('if-match'),
    req.header('x-receipt-inspection-id'),
    req.header('content-type'),
    req.body,
  ];
  return createHmac('sha256', config.get('JWT_ACCESS_SECRET'))
    .update('bamrak:owner-decision:v1\0')
    .update(JSON.stringify(data))
    .digest('base64url');
}
