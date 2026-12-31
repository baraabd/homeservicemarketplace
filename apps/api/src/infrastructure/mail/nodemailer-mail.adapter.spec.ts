import type { AppConfigService } from '../../config/app-config.service';
import { NodemailerMailAdapter } from './nodemailer-mail.adapter';
import * as nodemailer from 'nodemailer';

// Mock nodemailer at the module level so `createTransport` returns a fake.
const mockSendMail = jest.fn().mockResolvedValue({ messageId: 'test-id' });
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: mockSendMail })),
}));

const mockedCreateTransport = jest.mocked(nodemailer.createTransport);

function makeConfig(overrides: Record<string, unknown> = {}): AppConfigService {
  const values: Record<string, unknown> = {
    SMTP_HOST: 'localhost',
    SMTP_PORT: 1025,
    SMTP_SECURE: false,
    SMTP_USER: undefined,
    SMTP_PASS: undefined,
    SMTP_FROM: 'noreply@test.local',
    ...overrides,
  };
  return {
    get: (k: string) => values[k],
    isProduction: values.hardened === true,
  } as unknown as AppConfigService;
}

describe('NodemailerMailAdapter', () => {
  beforeEach(() => {
    mockSendMail.mockClear();
    mockedCreateTransport.mockClear();
  });

  it.each([false, true])('requires verified TLS in hardened mode (implicit=%s)', (secure) => {
    const adapter = new NodemailerMailAdapter(makeConfig({ hardened: true, SMTP_SECURE: secure }));
    adapter.onModuleInit();
    expect(mockedCreateTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        secure,
        requireTLS: !secure,
        tls: { rejectUnauthorized: true },
      }),
    );
  });

  it('retains plaintext SMTP for disposable local mail fixtures only', () => {
    const adapter = new NodemailerMailAdapter(makeConfig());
    adapter.onModuleInit();
    expect(mockedCreateTransport).toHaveBeenCalledWith(
      expect.objectContaining({ requireTLS: false }),
    );
  });

  it('calls transporter.sendMail with correct from/to/subject/text', async () => {
    const adapter = new NodemailerMailAdapter(makeConfig());
    adapter.onModuleInit();

    await adapter.send({
      to: 'user@example.com',
      subject: 'Verify your email',
      text: 'Click here: https://example.com/verify?token=abc',
    });

    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(mockSendMail).toHaveBeenCalledWith({
      from: 'بأمرك | BAmrak <noreply@test.local>',
      to: 'user@example.com',
      subject: 'Verify your email',
      text: 'Click here: https://example.com/verify?token=abc',
    });
  });

  it('propagates sendMail errors to the caller', async () => {
    mockSendMail.mockRejectedValueOnce(new Error('SMTP connection refused'));
    const adapter = new NodemailerMailAdapter(makeConfig());
    adapter.onModuleInit();

    await expect(adapter.send({ to: 'x@x.com', subject: 's', text: 't' })).rejects.toThrow(
      'SMTP connection refused',
    );
  });

  it('does not include auth when SMTP_USER/SMTP_PASS are absent', () => {
    const adapter = new NodemailerMailAdapter(
      makeConfig({ SMTP_USER: undefined, SMTP_PASS: undefined }),
    );
    adapter.onModuleInit();

    const opts = mockedCreateTransport.mock.calls[0]![0] as Record<string, unknown>;
    expect(opts).not.toHaveProperty('auth');
  });

  it('includes auth when SMTP_USER and SMTP_PASS are both set', () => {
    const adapter = new NodemailerMailAdapter(makeConfig({ SMTP_USER: 'u', SMTP_PASS: 'p' }));
    adapter.onModuleInit();

    const opts = mockedCreateTransport.mock.calls[0]![0] as Record<string, unknown>;
    expect(opts).toHaveProperty('auth', { user: 'u', pass: 'p' });
  });
});

describe('BAmrak delivery routing', () => {
  const id = 'c'.repeat(25);
  const mail = {
    to: 'someone@example.test',
    subject: 'Access',
    text: 'demo',
    messageId: `<${id}@example.test>`,
  };
  const resend = {
    SMTP_HOST: 'smtp.resend.com',
    SMTP_FROM: 'notify@example.test',
    SMTP_REPLY_TO: 'help@example.test',
    SMTP_PASS: 'dummy',
  };
  afterEach(() => jest.restoreAllMocks());

  it('reuses an opaque id across SMTP retries without placing user data in the key', async () => {
    const adapter = new NodemailerMailAdapter(makeConfig(resend));
    adapter.onModuleInit();
    await adapter.send(mail);
    await adapter.send(mail);
    expect(mockSendMail).toHaveBeenCalledTimes(2);
    for (const [options] of mockSendMail.mock.calls) {
      expect(options).toEqual({
        ...mail,
        from: 'بأمرك | BAmrak <notify@example.test>',
        replyTo: 'help@example.test',
        headers: { 'Resend-Idempotency-Key': `bamrak/${id}` },
      });
    }
  });

  it('omits provider-specific headers for generic relays', async () => {
    const adapter = new NodemailerMailAdapter(
      makeConfig({ SMTP_HOST: 'smtp.resend.com.other.test' }),
    );
    adapter.onModuleInit();
    await adapter.send(mail);
    expect(mockSendMail.mock.calls[0][0]).not.toHaveProperty('headers');
  });

  it('keeps SMTP active for a blank webhook secret from Compose', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected'));
    const adapter = new NodemailerMailAdapter(
      makeConfig({ ...resend, RESEND_WEBHOOK_SECRET: '  ', SMTP_REPLY_TO: '  ' }),
    );
    adapter.onModuleInit();
    await adapter.send(mail);
    expect(fetcher).not.toHaveBeenCalled();
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(mockSendMail.mock.calls[0][0]).not.toHaveProperty('replyTo');
  });

  it('omits an empty reply address from the tagged Resend request', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ id: '47231d29-b3df-4870-8d35-cadf57f41c7c' }));
    const adapter = new NodemailerMailAdapter(
      makeConfig({ ...resend, RESEND_WEBHOOK_SECRET: 'fixture', SMTP_REPLY_TO: '' }),
    );
    adapter.onModuleInit();
    await adapter.send(mail);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).not.toHaveProperty('reply_to');
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('never retries over SMTP when a tagged API submission times out', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('timeout'));
    const adapter = new NodemailerMailAdapter(
      makeConfig({ ...resend, RESEND_WEBHOOK_SECRET: 'fixture' }),
    );
    adapter.onModuleInit();
    await expect(adapter.send(mail)).rejects.toMatchObject({ code: 'ECONNECTION' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(mockSendMail).not.toHaveBeenCalled();
  });
});
