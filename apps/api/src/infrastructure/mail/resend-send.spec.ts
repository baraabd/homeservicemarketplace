import { randomUUID } from 'node:crypto';

import { classifyMailFailure } from './mail-errors';
import { sendResendMail } from './resend-send';

const id = 'c'.repeat(25);
const message = {
  to: 'recipient@example.test',
  subject: 'Verification',
  text: 'private',
  html: '<p>private</p>',
  messageId: `<${id}@example.test>`,
};
const sender = 'BAmrak <hello@example.test>';
const reply = 'help@example.test';
const key = 'fixture-token';

describe('Resend transactional API', () => {
  beforeEach(() => jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('private')));
  afterEach(() => jest.restoreAllMocks());

  it('reuses one idempotency key and tag across retries and limits requests to Resend', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ id: randomUUID() }));
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    for (let i = 0; i < 2; i++)
      await expect(sendResendMail(key, message, sender, reply)).resolves.toEqual({});
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(timeout).toHaveBeenCalledWith(15_000);
    for (const [url, opts] of fetcher.mock.calls) {
      expect(url).toBe('https://api.resend.com/emails');
      expect(opts).toMatchObject({
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: `Bearer ${key}`, 'Idempotency-Key': `bamrak/${id}` },
      });
      expect(JSON.parse(String(opts?.body))).toEqual({
        from: sender,
        reply_to: reply,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
        tags: [{ name: 'bamrak_delivery_id', value: id }],
      });
    }
  });

  it.each([
    [401, 'config'],
    [403, 'config'],
    [422, 'permanent'],
    [409, 'transient'],
    [429, 'transient'],
    [500, 'transient'],
    [200, 'transient'],
  ] as const)(
    'maps provider status %i to %s without exposing body or credentials',
    async (status, failureClass) => {
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('private', { status }));
      const err = await sendResendMail(key, message, sender).catch((e: unknown) => e);
      expect(classifyMailFailure(err)).toEqual({ failureClass, smtpCode: null });
      expect(String(err)).toBe('Error: Resend submission failed');
    },
  );

  it('stops modified retries, rejects invalid IDs and sanitizes network errors', async () => {
    await expect(
      sendResendMail(key, { ...message, messageId: 'bad' }, sender),
    ).rejects.toMatchObject({ code: 'EMESSAGE' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ name: 'invalid_idempotent_request' }, { status: 409 }),
      );
    await expect(sendResendMail(key, message, sender)).rejects.toMatchObject({ code: 'EMESSAGE' });
    await expect(sendResendMail(key, message, sender)).rejects.toThrow('Resend submission failed');
  });
});
