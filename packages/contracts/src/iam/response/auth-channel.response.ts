/** A single OTP always has one concrete delivery channel. */
export type AuthOtpChannel = 'email' | 'whatsapp';
export const DEFAULT_AUTH_OTP_CHANNEL: AuthOtpChannel = 'whatsapp';

export const AUTH_LOGIN_MODES = ['whatsapp', 'email', 'both'] as const;
export type AuthLoginMode = (typeof AUTH_LOGIN_MODES)[number];
/** Preserve access to both methods until an operator selects a restriction. */
export const DEFAULT_AUTH_LOGIN_MODE: AuthLoginMode = 'both';

export function isAuthLoginMode(value: unknown): value is AuthLoginMode {
  return AUTH_LOGIN_MODES.some((mode) => mode === value);
}

export function isAuthChannelAllowed(mode: AuthLoginMode, channel: AuthOtpChannel): boolean {
  return mode === 'both' || mode === channel;
}

/** Safe public policy, independent of provider credentials and account identities. */
export interface AuthChannelConfiguration {
  loginMode: AuthLoginMode;
  /** Initial form and compatibility field for clients expecting one channel. */
  otpChannel: AuthOtpChannel;
  /** Configured, not a delivery receipt or permission to sign in. */
  whatsappAvailable: boolean;
}
