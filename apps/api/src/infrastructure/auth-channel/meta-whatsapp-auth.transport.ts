import type { AppConfigService } from '../../config/app-config.service';
import {
  isJsonObject,
  isProviderMessageId,
  requestWhatsAppJson,
  WhatsAppDeliveryError,
  type WhatsAppAuthTransport,
  type WhatsAppNotice,
  type WhatsAppProviderAcceptance,
} from './whatsapp-auth.transport';

export class MetaWhatsAppAuthTransport implements WhatsAppAuthTransport {
  constructor(private readonly config: AppConfigService) {}

  private hasSender(): boolean {
    return Boolean(
      this.config.get('WHATSAPP_ACCESS_TOKEN')?.trim() &&
      this.config.get('WHATSAPP_PHONE_NUMBER_ID') &&
      this.config.get('WHATSAPP_GRAPH_API_VERSION'),
    );
  }

  isConfigured(): boolean {
    return Boolean(
      this.hasSender() &&
      this.config.get('WHATSAPP_AUTH_TEMPLATE_NAME') &&
      this.config.get('WHATSAPP_AUTH_TEMPLATE_LANGUAGE') &&
      this.config.get('WHATSAPP_AUTH_TEMPLATE_APPROVED'),
    );
  }

  isNoticeConfigured(): boolean {
    const name = this.config.get('WHATSAPP_NOTIFICATION_TEMPLATE_NAME');
    return Boolean(
      this.hasSender() &&
      name &&
      name !== this.config.get('WHATSAPP_AUTH_TEMPLATE_NAME') &&
      this.config.get('WHATSAPP_NOTIFICATION_TEMPLATE_APPROVED'),
    );
  }

  async sendNotice(destination: string, notice: WhatsAppNotice, signal: AbortSignal) {
    if (!this.isNoticeConfigured() || !notice.url)
      throw new WhatsAppDeliveryError('EAUTH', {
        provider: 'meta',
        operation: 'configuration',
        reason: 'not_configured',
      });
    return this.send(destination, signal, {
      name: this.config.get('WHATSAPP_NOTIFICATION_TEMPLATE_NAME'),
      language: { code: 'ar' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: notice.body },
            { type: 'text', text: notice.url },
          ],
        },
      ],
    });
  }

  async sendCode(
    destination: string,
    code: string,
    signal: AbortSignal,
  ): Promise<WhatsAppProviderAcceptance> {
    return this.send(destination, signal, {
      name: this.config.get('WHATSAPP_AUTH_TEMPLATE_NAME'),
      language: { code: this.config.get('WHATSAPP_AUTH_TEMPLATE_LANGUAGE') },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      ],
    });
  }

  private async send(
    destination: string,
    signal: AbortSignal,
    template: {
      name: string | undefined;
      language: { code: string | undefined };
      components: object[];
    },
  ): Promise<WhatsAppProviderAcceptance> {
    const version = this.config.get('WHATSAPP_GRAPH_API_VERSION');
    const sender = this.config.get('WHATSAPP_PHONE_NUMBER_ID');
    // Origin is fixed: neither an administrator nor a request may redirect a bearer token.
    const endpoint = `https://graph.facebook.com/${version}/${sender}/messages`;
    const result = await requestWhatsAppJson(
      endpoint,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.get('WHATSAPP_ACCESS_TOKEN')}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: destination.slice(1),
          type: 'template',
          template,
        }),
      },
      signal,
      {},
      { provider: 'meta', operation: 'messages' },
    );
    // 2xx is provider acceptance, not delivery. Require the documented message ID.
    const message =
      isJsonObject(result) && Array.isArray(result.messages)
        ? result.messages.find(
            (item: unknown) => isJsonObject(item) && isProviderMessageId(item.id),
          )
        : undefined;
    if (!isJsonObject(message) || !isProviderMessageId(message.id))
      throw new WhatsAppDeliveryError('ECONNECTION', {
        provider: 'meta',
        operation: 'messages',
        reason: 'invalid_response',
      });
    return { provider: 'meta', messageId: message.id };
  }
}
