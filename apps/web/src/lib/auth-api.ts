import { nativeRuntime } from '../runtime/environment';
import { beginDeviceLogout, mobileLogout, forgetSession } from '../runtime/session';
import type {
  LegalAcceptanceInput,
  LegalDocumentsResponse,
  MeResponse,
  SessionStatusResponse,
  OtpChallengeResponse,
} from '@homeservicemarketplace/contracts';
import { api, BROWSER_LOGOUT_PATH } from './api';
import { extractAuthError } from './auth-error-code';
import { authRequestScope, recordSessionEnded, recordVerifiedLogin } from './auth-session-boundary';
import { withAuthCookieLock } from './auth-cookie-lock';

// ─── Auth API functions ──────────────────────────────────────────────────────
// Every function is a thin typed wrapper around the Axios client.
// The transport owns session material. Login and account UI receive no tokens.
//
// OTP flow (email-otp phase): both register() and login() return an OTP
// challenge envelope instead of a session. The session cookies are only
// issued by verifyOtp(), which is why that's the function the consumer
// must await before treating the user as authenticated.

export interface RegisterInput {
  email?: string;
  phoneNumber?: string;
  password: string;
  firstName: string;
  lastName: string;
  /** K02 — the exact policy versions shown next to the consent box. */
  legalAcceptance: LegalAcceptanceInput;
}

/** K02 — public: the current Terms/Privacy versions and whether signup is open. */
export async function getLegalDocuments(): Promise<LegalDocumentsResponse> {
  const { data } = await api.get<LegalDocumentsResponse>('/v1/legal/documents');
  // AuthProvider loads this module for every route. Defer runtime contracts
  // until signup requests its policy versions so the public selector stays isolated.
  const { LEGAL_DOCUMENT_KINDS } = await import('@homeservicemarketplace/contracts');
  if (
    !data ||
    !Array.isArray(data.documents) ||
    typeof data.acceptanceOpen !== 'boolean' ||
    data.documents.length !== LEGAL_DOCUMENT_KINDS.length ||
    !data.documents.every(
      (document) =>
        document &&
        typeof document.kind === 'string' &&
        typeof document.version === 'string' &&
        typeof document.path === 'string',
    ) ||
    !LEGAL_DOCUMENT_KINDS.every((kind) => data.documents.some((doc) => doc.kind === kind))
  ) {
    throw new Error('Legal policy information is unavailable');
  }
  return data;
}

export interface LoginInput {
  email?: string;
  phoneNumber?: string;
  /** Email sign-in requires a password; WhatsApp sign-in requests an OTP with a phone only. */
  password?: string;
}

export interface OtpResendResponse {
  success: true;
  expiresInSeconds: number;
}

export async function register(data: RegisterInput): Promise<OtpChallengeResponse> {
  const { data: body } = await api.post<OtpChallengeResponse>('/v1/auth/register', data);
  return body;
}

export async function login(data: LoginInput): Promise<OtpChallengeResponse> {
  const { data: body } = await api.post<OtpChallengeResponse>('/v1/auth/login', data);
  return body;
}

export async function verifyOtp(challengeId: string, code: string): Promise<void> {
  await withAuthCookieLock(authRequestScope(), async () => {
    await api.post('/v1/auth/verify-otp', { challengeId, code }, { timeout: 15_000 });
    // Publish before releasing the lock: a peer's queued old request must be
    // cancelled rather than issued with this new account's cookies.
    recordVerifiedLogin();
  });
}

/** Dedicated staff login; ordinary customer/provider authentication remains OTP based. */
export async function technicalLogin(email: string, password: string): Promise<void> {
  await withAuthCookieLock(authRequestScope(), async () => {
    await api.post('/v1/technical/auth/login', { email, password }, { timeout: 15_000 });
    recordVerifiedLogin();
  });
}

export async function resendOtp(challengeId: string): Promise<OtpResendResponse> {
  const { data } = await api.post<OtpResendResponse>('/v1/auth/resend-otp', { challengeId });
  if (
    !data ||
    data.success !== true ||
    !Number.isFinite(data.expiresInSeconds) ||
    data.expiresInSeconds <= 0
  )
    throw new Error('The verification request could not be confirmed.');
  return data;
}

export async function getMe(signal?: AbortSignal): Promise<MeResponse> {
  const { data } = await api.get<MeResponse>('/v1/auth/me', { signal });
  return data;
}

export async function getSession(signal?: AbortSignal): Promise<SessionStatusResponse> {
  const { data } = await api.get<SessionStatusResponse>('/v1/auth/session', { signal });
  return data;
}

export async function logout(mode: 'normal' | 'recovery' = 'normal'): Promise<void> {
  const scope = authRequestScope();
  // Disable restoration before the cookie lock, network or remote sign-out
  // can fail. The same operation also handles an explicit retry after restart.
  if (nativeRuntime) await beginDeviceLogout();
  await withAuthCookieLock(scope, async () => {
    // Keep both requests under one cookie lock. A rejected access token says
    // nothing about the refresh cookie, which is scoped to /v1/auth/refresh.
    const options = { timeout: 10_000, validateStatus: (status: number) => status === 204 };
    if (nativeRuntime) {
      await api.post(mobileLogout, undefined, options);
      await forgetSession();
      return;
    }
    if (mode === 'normal') {
      try {
        await api.post('/v1/auth/logout', undefined, options);
        return;
      } catch (error) {
        const { status, code } = extractAuthError(error);
        if (scope !== authRequestScope() || status !== 401 || code !== 'AUTH_INVALID_CREDENTIALS')
          throw error;
      }
    }
    await api.post(BROWSER_LOGOUT_PATH, undefined, options);
  });
}

export async function refresh(): Promise<void> {
  await withAuthCookieLock(authRequestScope(), () =>
    api.post('/v1/auth/refresh', undefined, { timeout: 15_000 }).then(() => undefined),
  );
}

export async function forgotPassword(email: string): Promise<void> {
  await api.post('/v1/auth/forgot-password', { email });
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await withAuthCookieLock(authRequestScope(), async () => {
    await api.post('/v1/auth/reset-password', { token, newPassword }, { timeout: 15_000 });
    recordSessionEnded();
    window.dispatchEvent(new Event('auth:credentials-reset'));
  });
}

export async function verifyEmail(token: string): Promise<void> {
  await api.post('/v1/auth/verify-email', { token });
}

export async function resendVerification(email: string): Promise<void> {
  await api.post('/v1/auth/resend-verification', { email });
}

export async function forgotPasswordOtp(phoneNumber: string): Promise<OtpChallengeResponse> {
  const { data } = await api.post<OtpChallengeResponse>('/v1/auth/forgot-password-otp', {
    phoneNumber,
  });
  return data;
}

export async function resetPasswordOtp(
  challengeId: string,
  code: string,
  newPassword: string,
): Promise<void> {
  await withAuthCookieLock(authRequestScope(), async () => {
    await api.post(
      '/v1/auth/reset-password-otp',
      { challengeId, code, newPassword },
      { timeout: 15_000 },
    );
    recordSessionEnded();
    window.dispatchEvent(new Event('auth:credentials-reset'));
  });
}
