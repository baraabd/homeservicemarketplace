import { Logger } from '@nestjs/common';
import type { EmailDelivery } from '@homeservicemarketplace/database';

import { WhatsAppAuthAdapter } from '../auth-channel/whatsapp-auth.adapter';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaService } from '../prisma/prisma.service';
import { MetricsService } from '../telemetry/metrics.service';
import { deliveryIdFromMessageId, DurableMailService, senderDomain } from './durable-mail.service';
import type { EmailDeliveryRepository } from './email-delivery.repository';
import { InMemoryMailAdapter } from './in-memory-mail.adapter';
import { MailEnvelopeCipher } from './mail-envelope.cipher';
import { MailMetrics } from './mail.metrics';

// R21 — the per-attempt state machine, with a fake repository. The same paths
// run against real PostgreSQL in test/integration/r21-*.integration.spec.ts.

const TOKEN = '079841';
const WORKER = 'w-1';

function harness(providerConfig?: Record<string, unknown>) {
  const cipher = MailEnvelopeCipher.ephemeral();
  const transport = new InMemoryMailAdapter();
  const metrics = new MailMetrics(new MetricsService());
  const repo = {
    markAccepted: jest.fn().mockResolvedValue(true),
    markRetry: jest.fn().mockResolvedValue(true),
    markClosed: jest.fn().mockResolvedValue(true),
    isSuppressed: jest.fn().mockResolvedValue(false),
  };
  const config = {
    get: (k: string) =>
      ({
        SMTP_FROM: 'Marketplace <no-reply@mail.example.test>',
        FRONTEND_URL: 'https://app.example.test',
        MAIL_DISPATCH_LEASE_MS: 90_000,
        ...providerConfig,
      })[k],
  } as unknown as AppConfigService;
  const whatsapp = {
    sendCode: jest.fn().mockResolvedValue({ provider: 'greenapi', messageId: 'synthetic-receipt' }),
  };
  const svc = new DurableMailService(
    transport,
    cipher,
    repo as unknown as EmailDeliveryRepository,
    {} as PrismaService,
    config,
    metrics,
    providerConfig ? new WhatsAppAuthAdapter(config) : (whatsapp as unknown as WhatsAppAuthAdapter),
  );
  const row = (over: Partial<EmailDelivery> = {}): EmailDelivery => {
    const messageKey = over.messageKey ?? 'auth.email_contact_otp:k1';
    return {
      id: 'cmabcdefghijklmnopqrstuv',
      messageKey,
      category: 'AUTH',
      template: 'auth.email_contact_otp',
      userId: 'u1',
      recipientHash: 'h',
      envelope: cipher.seal(messageKey, {
        to: 'ada@example.test',
        vars: { code: TOKEN, minutes: 5 },
      }),
      status: 'SENDING',
      attempts: 0,
      maxAttempts: 6,
      nextAttemptAt: new Date(),
      leaseUntil: new Date(Date.now() + 60_000),
      leasedBy: WORKER,
      lastErrorClass: null,
      lastSmtpCode: null,
      acceptedAt: null,
      outcomeAt: null,
      expiresAt: new Date(Date.now() + 15 * 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...over,
    } as EmailDelivery;
  };
  return { svc, repo, transport, cipher, row, whatsapp };
}

describe('DurableMailService.process', () => {
  it('records provider acceptance without claiming delivery or exposing the recipient and OTP', async () => {
    const h = harness();
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const key = 'auth.registration_otp:receipt';
    const row = h.row({
      messageKey: key,
      template: 'auth.registration_otp',
      envelope: h.cipher.seal(key, {
        to: '+966500000001',
        vars: { code: '012345', minutes: 5 },
        channel: 'whatsapp',
      }),
    });
    try {
      await h.svc.process(row, WORKER);
      expect(log).toHaveBeenCalledWith({
        msg: 'mail.delivery.accepted',
        template: row.template,
        attempts: 1,
        channel: 'whatsapp',
        provider: 'greenapi',
        deliveryConfirmed: false,
      });
      const output = JSON.stringify(log.mock.calls);
      expect(output).not.toContain('+966500000001');
      expect(output).not.toContain('012345');
    } finally {
      log.mockRestore();
    }
  });

  it('keeps the sealed WhatsApp channel across retries and never routes it to SMTP', async () => {
    const h = harness();
    const key = 'auth.registration_otp:whatsapp';
    const row = h.row({
      messageKey: key,
      template: 'auth.registration_otp',
      envelope: h.cipher.seal(key, {
        to: '+966500000001',
        vars: { code: '012345', minutes: 5 },
        channel: 'whatsapp',
      }),
    });
    await h.svc.process(row, WORKER);
    expect(h.whatsapp.sendCode).toHaveBeenCalledWith('+966500000001', '012345', {
      template: 'auth.registration_otp',
      minutes: 5,
    });
    expect(h.transport.outbox).toHaveLength(0);
    expect(h.repo.markAccepted).toHaveBeenCalledWith(row.id, WORKER, 1, null);
  });

  it('retries WhatsApp transport failures without falling back to email', async () => {
    const h = harness();
    h.whatsapp.sendCode.mockRejectedValueOnce(
      Object.assign(new Error('transport detail'), { code: 'ECONNECTION' }),
    );
    const key = 'auth.login_otp:whatsapp';
    const row = h.row({
      messageKey: key,
      template: 'auth.login_otp',
      envelope: h.cipher.seal(key, {
        to: '+966500000001',
        vars: { code: '012345', minutes: 5 },
        channel: 'whatsapp',
      }),
    });
    await h.svc.process(row, WORKER);
    expect(h.transport.outbox).toHaveLength(0);
    expect(h.repo.markRetry).toHaveBeenCalledWith(
      row.id,
      WORKER,
      1,
      expect.any(Date),
      'transient',
      null,
    );
    expect(h.repo.markAccepted).not.toHaveBeenCalled();
  });

  it('refuses email-only templates in a WhatsApp envelope', async () => {
    const h = harness();
    const key = 'auth.email_contact_otp:whatsapp';
    await h.svc.process(
      h.row({
        messageKey: key,
        envelope: h.cipher.seal(key, {
          to: '+966500000001',
          vars: { code: TOKEN, minutes: 5 },
          channel: 'whatsapp',
        }),
      }),
      WORKER,
    );
    expect(h.whatsapp.sendCode).not.toHaveBeenCalled();
    expect(h.transport.outbox).toHaveLength(0);
    expect(h.repo.markAccepted).not.toHaveBeenCalled();
  });

  it('sends a legacy envelope in the default language with a stable Message-ID and records ACCEPTED, not DELIVERED', async () => {
    const h = harness();
    await h.svc.process(h.row(), WORKER);
    const sent = h.transport.lastSentTo('ada@example.test')!;
    expect(sent.text).toContain(`Your code is ${TOKEN}`);
    expect(sent.html).toContain('<html lang="en" dir="ltr">');
    expect(sent.messageId).toBe('<cmabcdefghijklmnopqrstuv@mail.example.test>');
    expect(h.repo.markAccepted).toHaveBeenCalledWith('cmabcdefghijklmnopqrstuv', WORKER, 1, null);
  });

  it('temporary rejection (4xx) schedules a backed-off retry inside the validity window', async () => {
    const h = harness();
    jest
      .spyOn(h.transport, 'send')
      .mockRejectedValueOnce(Object.assign(new Error('451 try later'), { responseCode: 451 }));
    const before = Date.now();
    await h.svc.process(h.row({ attempts: 1 }), WORKER);
    const [, , attempts, when, cls, code] = h.repo.markRetry.mock.calls[0]!;
    expect([attempts, cls, code]).toEqual([2, 'transient', 451]);
    // attempt 2 → base 5s * 2 = 10s ± 20%
    expect((when as Date).getTime() - before).toBeGreaterThanOrEqual(8_000);
    expect((when as Date).getTime() - before).toBeLessThanOrEqual(12_500);
  });

  it('permanent rejection (5xx) closes FAILED and does not retry', async () => {
    const h = harness();
    jest
      .spyOn(h.transport, 'send')
      .mockRejectedValueOnce(Object.assign(new Error('550'), { responseCode: 550 }));
    await h.svc.process(h.row(), WORKER);
    expect(h.repo.markRetry).not.toHaveBeenCalled();
    expect(h.repo.markClosed).toHaveBeenCalledWith(
      expect.any(String),
      WORKER,
      'FAILED',
      1,
      'permanent',
      550,
    );
  });

  it('a spent attempt budget closes FAILED as exhausted transient', async () => {
    const h = harness();
    jest
      .spyOn(h.transport, 'send')
      .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }));
    await h.svc.process(h.row({ attempts: 5, maxAttempts: 6 }), WORKER);
    expect(h.repo.markClosed).toHaveBeenCalledWith(
      expect.any(String),
      WORKER,
      'FAILED',
      6,
      'transient',
      null,
    );
  });

  it('a retry that would land after the code expires closes EXPIRED instead', async () => {
    const h = harness();
    jest
      .spyOn(h.transport, 'send')
      .mockRejectedValueOnce(Object.assign(new Error('x'), { responseCode: 421 }));
    await h.svc.process(h.row({ attempts: 4, expiresAt: new Date(Date.now() + 2_000) }), WORKER);
    expect(h.repo.markClosed).toHaveBeenCalledWith(
      expect.any(String),
      WORKER,
      'EXPIRED',
      5,
      'expired',
      421,
    );
  });

  it('never sends an expired intent', async () => {
    const h = harness();
    const send = jest.spyOn(h.transport, 'send');
    await h.svc.process(h.row({ expiresAt: new Date(Date.now() - 1) }), WORKER);
    expect(send).not.toHaveBeenCalled();
    expect(h.repo.markClosed).toHaveBeenCalledWith(
      expect.any(String),
      WORKER,
      'EXPIRED',
      0,
      'expired',
      null,
    );
  });

  it('an envelope that does not open (key rotated, tampered, moved) closes FAILED/undecryptable without sending', async () => {
    const h = harness();
    const send = jest.spyOn(h.transport, 'send');
    const other = MailEnvelopeCipher.ephemeral().seal('auth.email_contact_otp:k1', {
      to: 'x@y.z',
      vars: { code: TOKEN, minutes: 5 },
    });
    await h.svc.process(h.row({ envelope: other }), WORKER);
    expect(send).not.toHaveBeenCalled();
    expect(h.repo.markClosed).toHaveBeenCalledWith(
      expect.any(String),
      WORKER,
      'FAILED',
      0,
      'undecryptable',
      null,
    );
  });

  it('suppression stops NOTIFICATION mail …', async () => {
    const h = harness();
    h.repo.isSuppressed.mockResolvedValue(true);
    const send = jest.spyOn(h.transport, 'send');
    const messageKey = 'n:1';
    await h.svc.process(
      h.row({
        messageKey,
        category: 'NOTIFICATION',
        template: 'provider.verification_action_required',
        envelope: h.cipher.seal(messageKey, { to: 'ada@example.test', vars: {} }),
      }),
      WORKER,
    );
    expect(send).not.toHaveBeenCalled();
    expect(h.repo.markClosed).toHaveBeenCalledWith(
      expect.any(String),
      WORKER,
      'SUPPRESSED',
      0,
      'suppressed',
      null,
    );
  });

  it('… but never AUTH mail: feedback cannot silently lock a user out of recovery', async () => {
    const h = harness();
    h.repo.isSuppressed.mockResolvedValue(true);
    await h.svc.process(h.row(), WORKER);
    expect(h.repo.isSuppressed).not.toHaveBeenCalled();
    expect(h.repo.markAccepted).toHaveBeenCalled();
  });

  it('logs never contain the recipient, the token or the driver message', async () => {
    const h = harness();
    const lines: string[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        lines.push(JSON.stringify(args[0]));
      });
    }
    jest.spyOn(h.transport, 'send').mockRejectedValueOnce(
      Object.assign(new Error(`451 ${TOKEN} ada@example.test smtp://u:p@h`), {
        responseCode: 451,
      }),
    );
    await h.svc.process(h.row(), WORKER);
    await h.svc.process(h.row(), WORKER);
    const all = lines.join('\n');
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain('ada@example.test');
    expect(all).not.toContain('smtp://');
    jest.restoreAllMocks();
  });
});

describe('WhatsApp failures through the actual adapter and durable dispatcher', () => {
  const phone = '+966500000001';
  const code = '012345';
  const token = 'private-test-provider-token';
  const privateText = `${phone} ${code} https://7107.api.greenapi.com/waInstance7107000000/sendMessage/${token}`;
  const config = {
    WHATSAPP_PROVIDER: 'greenapi',
    GREEN_API_URL: 'https://7107.api.greenapi.com',
    GREEN_API_ID_INSTANCE: '7107000000',
    GREEN_API_TOKEN: token,
    WHATSAPP_REQUEST_TIMEOUT_MS: 1000,
  };
  const json = (body: unknown) => Response.json(body);
  let lines: Record<string, unknown>[];

  beforeEach(() => {
    lines = [];
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        lines.push(args[0] as Record<string, unknown>);
      });
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error(privateText));
  });
  afterEach(() => jest.restoreAllMocks());

  function otpRow(h: ReturnType<typeof harness>, overrides: Partial<EmailDelivery> = {}) {
    const key = 'auth.login_otp:diagnostic';
    return h.row({
      messageKey: key,
      template: 'auth.login_otp',
      envelope: h.cipher.seal(key, {
        to: phone,
        vars: { code, minutes: 5 },
        channel: 'whatsapp',
      }),
      ...overrides,
    });
  }

  function expectPrivate() {
    const output = JSON.stringify(lines);
    for (const value of [phone, code, token, 'https://', privateText])
      expect(output).not.toContain(value);
  }

  it.each([
    { status: 401, reason: 'provider_unauthorized' },
    { status: 403, reason: 'provider_forbidden' },
    { status: 466, reason: 'provider_limit' },
  ])(
    'retains the state-check HTTP $status cause without provider text',
    async ({ status, reason }) => {
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(privateText, { status }));
      const h = harness(config);
      await h.svc.process(otpRow(h), WORKER);
      expect(lines).toContainEqual(
        expect.objectContaining({
          msg: 'mail.delivery.retry_scheduled',
          channel: 'whatsapp',
          provider: 'greenapi',
          providerOperation: 'getStateInstance',
          providerReason: reason,
          providerHttpStatus: status,
          errorCode: 'EAUTH',
          errClass: 'config',
          smtpCode: null,
        }),
      );
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
      expect(h.repo.markAccepted).not.toHaveBeenCalled();
      expect(h.transport.outbox).toHaveLength(0);
      expectPrivate();
    },
  );

  it.each(['notAuthorized', 'blocked', 'suspended', 'yellowCard'])(
    'identifies sender state %s rather than a bad token and retains it on final failure',
    async (state) => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => json({ stateInstance: state, privateText }));
      const h = harness(config);
      const row = otpRow(h);
      await h.svc.process(row, WORKER);
      await h.svc.process({ ...row, attempts: 5 }, WORKER);
      for (const msg of ['mail.delivery.retry_scheduled', 'mail.delivery.closed']) {
        expect(lines).toContainEqual(
          expect.objectContaining({
            msg,
            channel: 'whatsapp',
            provider: 'greenapi',
            providerOperation: 'getStateInstance',
            providerReason: 'sender_unavailable',
            providerState: state,
            errorCode: 'EAUTH',
            errClass: 'config',
          }),
        );
      }
      expect(h.repo.markClosed).toHaveBeenCalledWith(row.id, WORKER, 'FAILED', 6, 'config', null);
      expect(h.repo.markAccepted).not.toHaveBeenCalled();
      expectPrivate();
    },
  );

  it.each([
    { status: 403, template: false, reason: 'provider_forbidden' },
    { status: 403, template: true, reason: 'provider_forbidden' },
    { status: 466, template: false, reason: 'provider_limit' },
  ])(
    'identifies send HTTP $status with template=$template and preserves it on expiry',
    async ({ status, template, reason }) => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(json({ stateInstance: 'authorized' }))
        .mockResolvedValueOnce(new Response(privateText, { status }));
      const h = harness({
        ...config,
        GREEN_API_AUTH_TEMPLATE_ID: template ? 'private-template' : undefined,
      });
      await h.svc.process(otpRow(h, { expiresAt: new Date(Date.now() + 2000) }), WORKER);
      expect(lines).toContainEqual(
        expect.objectContaining({
          msg: 'mail.delivery.closed',
          status: 'EXPIRED',
          channel: 'whatsapp',
          provider: 'greenapi',
          providerOperation: template ? 'sendTemplate' : 'sendMessage',
          providerReason: reason,
          providerHttpStatus: status,
          errorCode: 'EAUTH',
        }),
      );
      expect(h.repo.markRetry).not.toHaveBeenCalled();
      expect(h.repo.markAccepted).not.toHaveBeenCalled();
      expectPrivate();
      expect(JSON.stringify(lines)).not.toContain('private-template');
    },
  );

  it('can retry successfully after sender reauthorization without claiming recipient delivery', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ stateInstance: 'notAuthorized' }))
      .mockResolvedValueOnce(json({ stateInstance: 'authorized' }))
      .mockResolvedValueOnce(json({ idMessage: 'receipt-after-reauthorization' }));
    const h = harness(config);
    const row = otpRow(h);
    await h.svc.process(row, WORKER);
    expect(h.repo.markRetry).toHaveBeenCalledTimes(1);
    await h.svc.process({ ...row, attempts: 1 }, WORKER);
    expect(h.repo.markAccepted).toHaveBeenCalledWith(row.id, WORKER, 2, null);
    expect(lines).toContainEqual(
      expect.objectContaining({
        msg: 'mail.delivery.accepted',
        provider: 'greenapi',
        deliveryConfirmed: false,
      }),
    );
    expect(h.transport.outbox).toHaveLength(0);
    expectPrivate();
  });

  it('does not expose an unknown sender-state string or a nested network error', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ stateInstance: privateText }));
    const h = harness(config);
    const row = otpRow(h);
    await h.svc.process(row, WORKER);
    expect(lines).toContainEqual(
      expect.objectContaining({
        providerState: 'unknown',
        providerReason: 'sender_unavailable',
        errClass: 'transient',
      }),
    );
    await h.svc.process({ ...row, attempts: 1 }, WORKER);
    expect(lines).toContainEqual(
      expect.objectContaining({
        providerOperation: 'getStateInstance',
        providerReason: 'request_failed',
        errClass: 'transient',
      }),
    );
    expectPrivate();
  });

  it('distinguishes an active Meta provider from Green API configuration failures', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(privateText, { status: 401 }));
    const h = harness({
      ...config,
      WHATSAPP_PROVIDER: 'meta',
      WHATSAPP_ACCESS_TOKEN: token,
      WHATSAPP_PHONE_NUMBER_ID: '123456789',
      WHATSAPP_GRAPH_API_VERSION: 'v27.0',
      WHATSAPP_AUTH_TEMPLATE_NAME: 'account_code',
      WHATSAPP_AUTH_TEMPLATE_LANGUAGE: 'ar',
      WHATSAPP_AUTH_TEMPLATE_APPROVED: true,
    });
    await h.svc.process(otpRow(h), WORKER);
    expect(lines).toContainEqual(
      expect.objectContaining({
        provider: 'meta',
        providerOperation: 'messages',
        providerHttpStatus: 401,
        providerReason: 'provider_unauthorized',
        errClass: 'config',
      }),
    );
    expectPrivate();
  });
});

describe('DurableMailService.enqueue throttle', () => {
  function withCounts(recent: number) {
    const h = harness();
    const repo = h.repo as unknown as Record<string, jest.Mock>;
    repo.countRecent = jest.fn().mockResolvedValue(recent);
    repo.expirePendingOtp = jest.fn().mockResolvedValue({ count: 0 });
    repo.insertIfAbsent = jest.fn().mockResolvedValue({ id: 'd1' });
    return { ...h, repo };
  }
  const tx = {} as never;
  const later = () => new Date(Date.now() + 60_000);

  it('drops the 7th anonymous-triggerable message to one address silently (no row, no error)', async () => {
    const h = withCounts(6);
    const t = await h.svc.enqueue(
      {
        template: 'auth.email_contact_otp',
        to: 'a@x.test',
        vars: { code: TOKEN, minutes: 5 },
        expiresAt: later(),
      },
      tx,
    );
    expect(t).toEqual({ deliveryId: null, intent: null });
    expect(h.repo.insertIfAbsent).not.toHaveBeenCalled();
  });

  it.each(['auth.registration_otp', 'auth.email_contact_otp'] as const)(
    'throttles repeated %s codes for one email recipient',
    async (template) => {
      const h = withCounts(6);
      const ticket = await h.svc.enqueue(
        {
          template,
          channel: 'email',
          to: 'a@x.test',
          vars: { code: '012345', minutes: 5 },
          expiresAt: later(),
        },
        tx,
      );
      expect(ticket).toEqual({ deliveryId: null, intent: null });
      expect(h.repo.insertIfAbsent).not.toHaveBeenCalled();
    },
  );

  it('rejects email-contact proof routed to a WhatsApp destination before inserting an intent', async () => {
    const h = withCounts(0);
    await expect(
      h.svc.enqueue(
        {
          template: 'auth.email_contact_otp',
          channel: 'whatsapp',
          to: '+966500000001',
          vars: { code: '012345', minutes: 5 },
          expiresAt: later(),
        },
        tx,
      ),
    ).rejects.toMatchObject({ code: 'EENVELOPE' });
    expect(h.repo.insertIfAbsent).not.toHaveBeenCalled();
  });

  it('seals the requested email locale and uses it on a later delivery attempt', async () => {
    const h = withCounts(0);
    await h.svc.enqueue(
      {
        locale: 'ar',
        template: 'auth.registration_otp',
        to: 'a@x.test',
        vars: { code: '012345', minutes: 5 },
        expiresAt: later(),
      },
      tx,
    );
    const intent = h.repo.insertIfAbsent.mock.calls[0][0];
    const queued = h.row({ ...intent, attempts: 1 });
    await h.svc.process(queued, WORKER);
    const message = h.transport.lastSentTo('a@x.test')!;
    expect(message.text).toContain('012345');
    expect(message.text).not.toContain('Your code');
    expect(message.html).toContain('<html lang="ar" dir="rtl">');
  });

  it('records the 6th', async () => {
    const h = withCounts(5);
    const t = await h.svc.enqueue(
      {
        template: 'auth.email_contact_otp',
        to: 'a@x.test',
        vars: { code: TOKEN, minutes: 5 },
        expiresAt: later(),
      },
      tx,
    );
    expect(t.deliveryId).toBe('d1');
  });

  it('shares the recipient budget between email login and signup', async () => {
    const h = withCounts(99);
    const t = await h.svc.enqueue(
      {
        template: 'auth.login_otp',
        to: 'a@x.test',
        vars: { code: '123456', minutes: 5 },
        expiresAt: later(),
      },
      tx,
    );
    expect(t.deliveryId).toBeNull();
    expect(h.repo.countRecent).toHaveBeenCalledWith(
      expect.any(String),
      ['auth.login_otp', 'auth.registration_otp'],
      expect.any(Date),
      tx,
    );
  });

  it.each([
    { template: 'auth.login_otp' as const, recent: 5, permitted: true },
    { template: 'auth.login_otp' as const, recent: 6, permitted: false },
    { template: 'auth.registration_otp' as const, recent: 5, permitted: true },
    { template: 'auth.registration_otp' as const, recent: 6, permitted: false },
  ])(
    'bounds WhatsApp $template delivery when $recent sign-in messages were already queued',
    async ({ template, recent, permitted }) => {
      const h = withCounts(recent);
      const ticket = await h.svc.enqueue(
        {
          template,
          channel: 'whatsapp',
          userId: 'recipient',
          to: '+966501234567',
          vars: { code: '123456', minutes: 5 },
          expiresAt: later(),
        },
        tx,
      );
      expect(h.repo.countRecent).toHaveBeenCalledWith(
        expect.any(String),
        ['auth.login_otp', 'auth.registration_otp'],
        expect.any(Date),
        tx,
      );
      if (permitted) {
        expect(ticket.deliveryId).toBe('d1');
        expect(h.repo.insertIfAbsent).toHaveBeenCalledTimes(1);
        expect(h.repo.expirePendingOtp).toHaveBeenCalledWith(
          'recipient',
          h.repo.insertIfAbsent.mock.calls[0][0].recipientHash,
          template,
          tx,
        );
      } else {
        expect(ticket).toEqual({ deliveryId: null, intent: null });
        expect(h.repo.expirePendingOtp).not.toHaveBeenCalled();
        expect(h.repo.insertIfAbsent).not.toHaveBeenCalled();
      }
    },
  );

  it('rejects invalid template variables before anything is stored', async () => {
    const h = withCounts(0);
    await expect(
      h.svc.enqueue(
        {
          template: 'auth.login_otp',
          to: 'a@x.test',
          vars: { code: '<script>', minutes: 5 },
          expiresAt: later(),
        },
        tx,
      ),
    ).rejects.toThrow(/Invalid variables/);
    expect(h.repo.insertIfAbsent).not.toHaveBeenCalled();
  });
});

describe('Message-ID helpers', () => {
  it('derive the sender domain from SMTP_FROM in either address form', () => {
    expect(senderDomain('Marketplace <No-Reply@Mail.Example.test>')).toBe('mail.example.test');
    expect(senderDomain('no-reply@example.test')).toBe('example.test');
    expect(senderDomain('garbage')).toBe('localhost');
  });

  it('only decode ids we could have minted', () => {
    expect(deliveryIdFromMessageId('<cmabcdefghijklmnopqrstuv@mail.example.test>')).toBe(
      'cmabcdefghijklmnopqrstuv',
    );
    expect(deliveryIdFromMessageId('cmabcdefghijklmnopqrstuv@x.test')).toBe(
      'cmabcdefghijklmnopqrstuv',
    );
    expect(deliveryIdFromMessageId('<../../etc@x>')).toBeNull();
    expect(deliveryIdFromMessageId("<a'; DROP TABLE x;--@x.test>")).toBeNull();
  });
});
