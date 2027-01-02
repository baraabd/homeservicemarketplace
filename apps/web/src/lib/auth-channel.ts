import {
  isAuthChannelAllowed,
  isAuthLoginMode,
  type AuthChannelConfiguration,
  type AuthOtpChannel,
} from '@homeservicemarketplace/contracts';
import { api } from './api';
import { AUTH_CONFIG_PATH } from './auth-policy-query';

export type OtpChannel = AuthOtpChannel;
export type AuthConfiguration = AuthChannelConfiguration;

export async function getAuthConfiguration(): Promise<AuthConfiguration> {
  const { data } = await api.get<AuthConfiguration>(AUTH_CONFIG_PATH, { timeout: 10_000 });
  // A pre-upgrade API only names one channel. Never infer permission to switch
  // from provider readiness, even when both transports are configured.
  const loginMode = data?.loginMode === undefined ? data?.otpChannel : data.loginMode;
  if (
    !data ||
    !['email', 'whatsapp'].includes(data.otpChannel) ||
    !isAuthLoginMode(loginMode) ||
    !isAuthChannelAllowed(loginMode, data.otpChannel) ||
    typeof data.whatsappAvailable !== 'boolean'
  ) {
    throw new Error('Authentication configuration is unavailable');
  }
  return { ...data, loginMode };
}
