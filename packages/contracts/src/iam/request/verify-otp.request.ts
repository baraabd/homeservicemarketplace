import type { RegisterRequest } from './register.request';

// Payload for POST /v1/auth/verify-otp. The backend derives the challenge
// purpose (REGISTRATION_OTP vs LOGIN_OTP) from the stored challenge row —
// the client never controls the purpose, only references an opaque handle.
export interface VerifyOtpRequest {
  challengeId: string;
  /** Collected only after successful ownership proof for a new identity. */
  signup?: Pick<RegisterRequest, 'firstName' | 'lastName' | 'legalAcceptance'>;
  code: string; // 6 numeric digits
}
