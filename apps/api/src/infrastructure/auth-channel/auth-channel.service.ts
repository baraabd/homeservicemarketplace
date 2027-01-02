import { ConflictException, Injectable } from '@nestjs/common';
import {
  AuthErrorCode,
  DEFAULT_AUTH_LOGIN_MODE,
  DEFAULT_AUTH_OTP_CHANNEL,
  isAuthChannelAllowed,
  isAuthLoginMode,
  type AuthLoginMode,
  type AuthChannelConfiguration,
  type AuthOtpChannel,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';

import { AppConfigService } from '../../config/app-config.service';
import { assertPrimaryAdmin } from '../../modules/iam/authorization/primary-admin';
import { AppError } from '../../shared/errors/app-error';
import { lockAuthAccount } from '../persistence/iam/auth-account-lock';
import { lockPlatformSettingForRead } from '../persistence/settings/platform-setting-lock';
import { PlatformSettingRepository } from '../persistence/settings/platform-setting.repository';
import { WhatsAppAuthAdapter } from './whatsapp-auth.adapter';

export const AUTH_OTP_CHANNEL_SETTING = 'auth.otpChannel';

@Injectable()
export class AuthChannelService {
  constructor(
    private readonly settings: PlatformSettingRepository,
    private readonly whatsapp: WhatsAppAuthAdapter,
    private readonly config: AppConfigService,
  ) {}

  async getChannel(tx?: PrismaTx): Promise<AuthOtpChannel> {
    const { otpChannel: channel } = await this.getPublicConfig(tx);
    if (channel === 'whatsapp') this.assertWhatsAppReady();
    return channel;
  }

  private async getLoginMode(tx?: PrismaTx): Promise<AuthLoginMode> {
    const row = await this.settings.findByKey(AUTH_OTP_CHANNEL_SETTING, tx);
    if (!row) return DEFAULT_AUTH_LOGIN_MODE;
    if (!isAuthLoginMode(row.value))
      throw new AppError(
        'DEPENDENCY_UNAVAILABLE',
        'Authentication configuration is unavailable.',
        503,
      );
    return row.value;
  }

  async getPublicConfig(tx?: PrismaTx): Promise<AuthChannelConfiguration> {
    const loginMode = await this.getLoginMode(tx);
    const whatsappAvailable = this.whatsapp.isConfigured();
    // Only the dual policy may fall back to email during a provider outage.
    const otpChannel =
      loginMode === 'both' ? (whatsappAvailable ? DEFAULT_AUTH_OTP_CHANNEL : 'email') : loginMode;
    return { loginMode, otpChannel, whatsappAvailable };
  }

  /** Take this before any account lock, matching the admin settings write order.
   * Check authorization independently of transport readiness. An allowed OTP
   * already delivered can still be verified during a provider outage. */
  async assertAllowed(channel: AuthOtpChannel, tx: PrismaTx): Promise<void> {
    await lockPlatformSettingForRead(tx, AUTH_OTP_CHANNEL_SETTING);
    const { loginMode } = await this.getPublicConfig(tx);
    if (!isAuthChannelAllowed(loginMode, channel))
      throw new ConflictException({ code: AuthErrorCode.ChannelChanged });
  }

  assertWhatsAppReady(): void {
    if (!this.whatsapp.isConfigured())
      throw new AppError(
        'DEPENDENCY_UNAVAILABLE',
        'WhatsApp authentication is not configured.',
        503,
      );
  }

  /** Run under the settings transaction and account lock. A switch cannot
   * remove the operator's own verified way back into the platform. */
  async assertSelectable(mode: unknown, adminUserId: string, tx: PrismaTx): Promise<void> {
    // The global channel also controls the primary administrator's next login.
    // Only that account may switch it or restore the default once designated.
    if (!isAuthLoginMode(mode))
      throw new AppError('VALIDATION_ERROR', 'Unsupported authentication channel.', 400);
    await lockAuthAccount(tx, adminUserId);
    if (this.config.get('PRIMARY_ADMIN_USER_ID'))
      await assertPrimaryAdmin(adminUserId, tx, this.config);
    if (isAuthChannelAllowed(mode, 'whatsapp')) this.assertWhatsAppReady();
    const user = await tx.user.findUnique({
      where: { id: adminUserId },
      select: {
        email: true,
        emailVerifiedAt: true,
        phoneNumber: true,
        phoneVerifiedAt: true,
        status: true,
        isActive: true,
        deletedAt: true,
      },
    });
    if (!user || user.status !== 'ACTIVE' || !user.isActive || user.deletedAt)
      throw new AppError('FORBIDDEN', 'Account is not active.', 403);
    const ready =
      (isAuthChannelAllowed(mode, 'whatsapp') && user.phoneNumber && user.phoneVerifiedAt) ||
      (isAuthChannelAllowed(mode, 'email') && user.email && user.emailVerifiedAt);
    if (!ready)
      throw new AppError(
        'VALIDATION_ERROR',
        'Verify your own contact for this channel before switching.',
        400,
      );
  }
}
