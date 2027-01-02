import type { AppConfigService } from '../../config/app-config.service';
import { renderWhatsAppOtp, type WhatsAppOtpContext } from './whatsapp-otp';
import { isGreenApiOrigin } from '../../config/green-api.config';
import {
  isJsonObject,
  isProviderMessageId,
  greenApiSenderState,
  requestWhatsAppJson,
  WhatsAppDeliveryError,
  type WhatsAppAuthTransport,
  type WhatsAppNotice,
  type WhatsAppProviderAcceptance,
} from './whatsapp-auth.transport';

// GREEN-API also returns 400 while starting or unauthorized. Preserve the
// dispatcher's bounded retry instead of treating every 400 as a bad envelope.
// Error bodies are discarded because quota errors can contain recipient lists.
const GREEN_API_STATUS_CODES = {
  400: 'ECONNECTION',
  408: 'ETIMEDOUT',
  466: 'EAUTH',
  499: 'ETIMEDOUT',
} as const;
// A transient routing failure can return an empty 404 on the sender lookup.
// No recipient or OTP has been submitted. Let the durable queue retry the GET
// within its existing budget, keeping a 404 on either send operation terminal.
const GREEN_API_STATE_STATUS_CODES = { ...GREEN_API_STATUS_CODES, 404: 'ECONNECTION' } as const;
const AUTHORIZED_STATE_CACHE_MS = 5_000;

export class GreenApiWhatsAppAuthTransport implements WhatsAppAuthTransport {
  private authorizedUntil = 0;
  private authorizationCheck?: Promise<void>;

  constructor(private readonly config: AppConfigService) {}

  isConfigured(): boolean {
    const origin = this.config.get('GREEN_API_URL');
    return Boolean(
      origin &&
      isGreenApiOrigin(origin) &&
      this.config.get('GREEN_API_ID_INSTANCE') &&
      this.config.get('GREEN_API_TOKEN')?.trim(),
    );
  }

  isNoticeConfigured(): boolean {
    const auth = this.config.get('GREEN_API_AUTH_TEMPLATE_ID');
    const utility = this.config.get('GREEN_API_NOTIFICATION_TEMPLATE_ID');
    return this.isConfigured() && (!auth || Boolean(utility && auth !== utility));
  }

  async sendNotice(destination: string, notice: WhatsAppNotice, signal: AbortSignal) {
    const templateId = this.config.get('GREEN_API_NOTIFICATION_TEMPLATE_ID');
    if (!this.isNoticeConfigured() || (templateId && !notice.url))
      throw new WhatsAppDeliveryError('EAUTH', {
        provider: 'greenapi',
        operation: 'configuration',
        reason: 'not_configured',
      });
    return this.send(
      destination,
      signal,
      templateId
        ? { templateId, params: [notice.body, notice.url!] }
        : { message: notice.text, linkPreview: false },
    );
  }

  async sendCode(
    destination: string,
    code: string,
    signal: AbortSignal,
    context?: WhatsAppOtpContext,
  ): Promise<WhatsAppProviderAcceptance> {
    const templateId = this.config.get('GREEN_API_AUTH_TEMPLATE_ID');
    return this.send(
      destination,
      signal,
      templateId
        ? { templateId, params: [code] }
        : {
            message: renderWhatsAppOtp(code, context),
            linkPreview: false,
          },
    );
  }

  private async send(
    destination: string,
    signal: AbortSignal,
    content: { templateId: string; params: string[] } | { message: string; linkPreview: false },
  ): Promise<WhatsAppProviderAcceptance> {
    // Recheck here before building a URL: never send a token to an arbitrary host,
    // including when a transport is constructed directly outside the Nest module.
    if (!this.isConfigured())
      throw new WhatsAppDeliveryError('EAUTH', {
        provider: 'greenapi',
        operation: 'configuration',
        reason: 'not_configured',
      });
    const origin = new URL(this.config.get('GREEN_API_URL')!).origin;
    const instance = encodeURIComponent(this.config.get('GREEN_API_ID_INSTANCE')!);
    const token = encodeURIComponent(this.config.get('GREEN_API_TOKEN')!);
    const endpoint = (method: 'getStateInstance' | 'sendMessage' | 'sendTemplate') =>
      `${origin}/waInstance${instance}/${method}/${token}`;

    // GREEN-API may queue messages for 24 hours while unauthorized. A brief
    // shared positive-state check avoids its one-request/second state limit.
    // A later disconnect can still delay delivery; this is no delivery receipt.
    await this.assertAuthorized(endpoint('getStateInstance'), signal);

    const body = { chatId: `${destination.slice(1)}@c.us`, ...content };
    const operation = 'templateId' in content ? 'sendTemplate' : 'sendMessage';
    try {
      const result = await requestWhatsAppJson(
        endpoint(operation),
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        signal,
        GREEN_API_STATUS_CODES,
        { provider: 'greenapi', operation },
      );
      // This acknowledges the provider queue only; it is not a delivery receipt.
      if (!isJsonObject(result) || !isProviderMessageId(result.idMessage))
        throw new WhatsAppDeliveryError('ECONNECTION', {
          provider: 'greenapi',
          operation,
          reason: 'invalid_response',
        });
      return { provider: 'greenapi', messageId: result.idMessage };
    } catch (error) {
      this.authorizedUntil = 0;
      throw error;
    }
  }

  private assertAuthorized(endpoint: string, signal: AbortSignal): Promise<void> {
    if (Date.now() < this.authorizedUntil) return Promise.resolve();
    // Per-process singleton only. Cross-replica rate limits remain transient
    // delivery failures handled by the existing durable retry budget.
    if (!this.authorizationCheck) {
      this.authorizationCheck = this.checkSenderState(endpoint, signal).finally(() => {
        this.authorizationCheck = undefined;
      });
    }
    return this.authorizationCheck;
  }

  private async checkSenderState(endpoint: string, signal: AbortSignal): Promise<void> {
    const state = await requestWhatsAppJson(
      endpoint,
      { method: 'GET' },
      signal,
      GREEN_API_STATE_STATUS_CODES,
      { provider: 'greenapi', operation: 'getStateInstance' },
    );
    if (!isJsonObject(state) || typeof state.stateInstance !== 'string')
      throw new WhatsAppDeliveryError('ECONNECTION', {
        provider: 'greenapi',
        operation: 'getStateInstance',
        reason: 'invalid_response',
      });
    if (state.stateInstance !== 'authorized')
      throw new WhatsAppDeliveryError(
        ['notAuthorized', 'blocked', 'suspended', 'yellowCard'].includes(state.stateInstance)
          ? 'EAUTH'
          : 'ECONNECTION',
        {
          provider: 'greenapi',
          operation: 'getStateInstance',
          reason: 'sender_unavailable',
          senderState: greenApiSenderState(state.stateInstance),
        },
      );
    this.authorizedUntil = Date.now() + AUTHORIZED_STATE_CACHE_MS;
  }
}
