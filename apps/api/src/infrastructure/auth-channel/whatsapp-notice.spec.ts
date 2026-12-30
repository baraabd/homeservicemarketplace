import type { AppConfigService } from '../../config/app-config.service';
import { WhatsAppAuthAdapter } from './whatsapp-auth.adapter';

const phone = '+966500000001';
const url = 'https://app.example.test/home/requests/r1/bids/b1';
const notice = { text: 'وصلك عرض جديد\n' + url, body: 'وصلك عرض جديد', url };
function sender(settings: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    WHATSAPP_PROVIDER: 'greenapi',
    GREEN_API_URL: 'https://7107.api.greenapi.com',
    GREEN_API_ID_INSTANCE: '7107000000',
    GREEN_API_TOKEN: 'synthetic-instance-token',
    WHATSAPP_REQUEST_TIMEOUT_MS: 1000,
    WHATSAPP_ACCESS_TOKEN: 'synthetic-meta-token',
    WHATSAPP_PHONE_NUMBER_ID: '12345678',
    WHATSAPP_GRAPH_API_VERSION: 'v27.0',
    WHATSAPP_AUTH_TEMPLATE_NAME: 'auth',
    ...settings,
  };
  return new WhatsAppAuthAdapter({ get: (key: string) => values[key] } as AppConfigService);
}

describe('WhatsApp marketplace delivery', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([undefined, 'approved-utility'])(
    'uses GREEN-API text or a separate WABA utility template (%s)',
    async (templateId) => {
      const fetcher = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json({ stateInstance: 'authorized' }))
        .mockResolvedValueOnce(Response.json({ idMessage: 'receipt' }));
      await expect(
        sender(
          templateId
            ? { GREEN_API_AUTH_TEMPLATE_ID: 'auth', GREEN_API_NOTIFICATION_TEMPLATE_ID: templateId }
            : {},
        ).sendNotice(phone, notice),
      ).resolves.toEqual({ provider: 'greenapi', messageId: 'receipt' });
      const [endpoint, init] = fetcher.mock.calls[1]!;
      expect(endpoint).toContain(templateId ? '/sendTemplate/' : '/sendMessage/');
      expect(JSON.parse(String(init?.body))).toEqual({
        chatId: '966500000001@c.us',
        ...(templateId
          ? { templateId, params: [notice.body, url] }
          : { message: notice.text, linkPreview: false }),
      });
      expect(init?.signal).toBe(fetcher.mock.calls[0]?.[1]?.signal);
    },
  );

  it('sends an approved Arabic Meta utility template without an authentication button', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ messages: [{ id: 'wa.1' }] }));
    await sender({
      WHATSAPP_PROVIDER: 'meta',
      WHATSAPP_NOTIFICATION_TEMPLATE_NAME: 'offer',
      WHATSAPP_NOTIFICATION_TEMPLATE_APPROVED: true,
    }).sendNotice(phone, notice);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)).template).toEqual({
      name: 'offer',
      language: { code: 'ar' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: notice.body },
            { type: 'text', text: url },
          ],
        },
      ],
    });
  });

  it.each([
    { GREEN_API_AUTH_TEMPLATE_ID: 'auth' },
    { GREEN_API_AUTH_TEMPLATE_ID: 'auth', GREEN_API_NOTIFICATION_TEMPLATE_ID: 'auth' },
    { WHATSAPP_PROVIDER: 'meta', WHATSAPP_NOTIFICATION_TEMPLATE_NAME: 'offer' },
    {
      WHATSAPP_PROVIDER: 'meta',
      WHATSAPP_NOTIFICATION_TEMPLATE_NAME: 'auth',
      WHATSAPP_NOTIFICATION_TEMPLATE_APPROVED: true,
    },
  ])(
    'refuses missing, unapproved or authentication templates before network I/O (%j)',
    async (settings) => {
      const fetcher = jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('unexpected network request'));
      await expect(sender(settings).sendNotice(phone, notice)).rejects.toMatchObject({
        code: 'EAUTH',
      });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
});
