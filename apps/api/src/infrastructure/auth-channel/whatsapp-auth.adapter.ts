import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import type { WhatsAppOtpContext } from './whatsapp-otp';
import { GreenApiWhatsAppAuthTransport } from './green-api-whatsapp-auth.transport';
import { MetaWhatsAppAuthTransport } from './meta-whatsapp-auth.transport';
import {
  WhatsAppDeliveryError,
  type WhatsAppAuthTransport,
  type WhatsAppNotice,
  type WhatsAppProviderAcceptance,
} from './whatsapp-auth.transport';

// Preserve the public error boundary used by the durable dispatcher and its callers.
export { WhatsAppDeliveryError } from './whatsapp-auth.transport';

@Injectable()
export class WhatsAppAuthAdapter {
  private readonly transport?: WhatsAppAuthTransport;
  private readonly provider?: 'greenapi' | 'meta';

  constructor(private readonly config: AppConfigService) {
    // The schema defaults to Meta. The fallback also keeps existing injected
    // config fixtures compatible; an unknown provider never selects a transport.
    const provider = config.get('WHATSAPP_PROVIDER') ?? 'meta';
    if (provider === 'meta' || provider === 'greenapi') this.provider = provider;
    if (provider === 'meta') this.transport = new MetaWhatsAppAuthTransport(config);
    if (provider === 'greenapi') this.transport = new GreenApiWhatsAppAuthTransport(config);
  }

  /** Local configuration only: no message send or provider request is triggered. */
  isConfigured(): boolean {
    return this.transport?.isConfigured() ?? false;
  }

  async sendCode(
    destination: string,
    code: string,
    context?: WhatsAppOtpContext,
  ): Promise<WhatsAppProviderAcceptance> {
    const signal = this.validate(destination, this.isConfigured(), /^[0-9]{6}$/.test(code));
    return this.transport!.sendCode(destination, code, signal, context);
  }

  async sendNotice(
    destination: string,
    notice: WhatsAppNotice,
  ): Promise<WhatsAppProviderAcceptance> {
    const signal = this.validate(
      destination,
      this.transport?.isNoticeConfigured() ?? false,
      Boolean(
        notice.text && notice.body && notice.text.length <= 4096 && notice.body.length <= 1024,
      ),
    );
    return this.transport!.sendNotice(destination, notice, signal);
  }

  private validate(destination: string, configured: boolean, valid: boolean): AbortSignal {
    if (!configured)
      throw new WhatsAppDeliveryError('EAUTH', {
        provider: this.provider,
        operation: 'configuration',
        reason: 'not_configured',
      });
    if (!/^\+[1-9][0-9]{6,14}$/.test(destination) || !valid)
      throw new WhatsAppDeliveryError('EENVELOPE', {
        provider: this.provider,
        operation: 'validation',
        reason: 'invalid_input',
      });

    // One timeout covers the sender state check, request and response bodies.
    return AbortSignal.timeout(this.config.get('WHATSAPP_REQUEST_TIMEOUT_MS'));
  }
}
