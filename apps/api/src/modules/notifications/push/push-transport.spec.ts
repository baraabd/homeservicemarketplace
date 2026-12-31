import { EventEmitter } from 'node:events';
import { connect } from 'node:http2';
import { JwtService } from '@nestjs/jwt';
import { sendNotification } from 'web-push';
import type { AppConfigService } from '../../../config/app-config.service';
import { PushTransport } from './push-transport';

jest.mock('node:http2', () => ({ connect: jest.fn() }));
jest.mock('web-push', () => ({ sendNotification: jest.fn() }));

const payload = { title: 'Bamrak', body: 'New message', path: '/provider/messages/m1' };

function makeTransport() {
  const values: Record<string, string> = {
    PUSH_APNS_TEAM_ID: 'team',
    PUSH_APNS_KEY_ID: 'identifier',
    PUSH_APNS_PRIVATE_KEY: 'key',
    PUSH_FCM_CLIENT_EMAIL: 'service@example.test',
    PUSH_FCM_PRIVATE_KEY: 'key',
    PUSH_FCM_PROJECT_ID: 'example-project',
    PUSH_VAPID_SUBJECT: 'mailto:admin@example.test',
    PUSH_VAPID_PUBLIC_KEY: 'public',
    PUSH_VAPID_PRIVATE_KEY: 'private',
  };
  return new PushTransport({ get: (key: string) => values[key] } as unknown as AppConfigService);
}

afterEach(() => {
  jest.restoreAllMocks();
});

it('sends web alerts with a short TTL and handles provider expiration', async () => {
  const send = jest.mocked(sendNotification);
  send.mockRejectedValueOnce({ statusCode: 410 }).mockRejectedValueOnce({ statusCode: 503 });
  const transport = makeTransport();
  const subscriber = {
    channel: 'web' as const,
    language: 'en' as const,
    surface: 'both' as const,
    address: 'https://web.push.apple.com/abcdefghijklmno123',
    auth: 'a',
    p256dh: 'b',
  };
  expect(await transport.send(subscriber, payload)).toBe('expired');
  expect(await transport.send(subscriber, payload)).toBe('unavailable');
  expect(send).toHaveBeenCalledWith(
    { endpoint: subscriber.address, keys: { auth: 'a', p256dh: 'b' } },
    JSON.stringify(payload),
    expect.objectContaining({
      TTL: 300,
      timeout: 8000,
      vapidDetails: {
        subject: 'mailto:admin@example.test',
        publicKey: 'public',
        privateKey: 'private',
      },
    }),
  );
});

it.each([
  ['both', 'com.bamrak.client'],
  ['provider', 'com.bamrak.professional'],
] as const)(
  'routes %s APNs via the enrolled bundle and includes the path beside aps',
  async (surface, topic) => {
    jest.spyOn(JwtService.prototype, 'sign').mockReturnValue('signed');
    const end = jest.fn();
    const stream = Object.assign(new EventEmitter(), {
      resume: jest.fn(),
      end,
      destroy: jest.fn(),
    });
    const request = jest.fn().mockReturnValue(stream);
    const session = Object.assign(new EventEmitter(), {
      request,
      setTimeout: jest.fn(),
      destroy: jest.fn(),
    });
    jest.mocked(connect).mockReturnValue(session as unknown as ReturnType<typeof connect>);
    const transport = makeTransport();
    const sent = transport.send(
      { channel: 'apns', language: 'en', surface, address: 'f'.repeat(64) },
      payload,
    );
    stream.emit('response', { ':status': 200 });
    stream.emit('close');
    expect(await sent).toBe('sent');
    expect(connect).toHaveBeenCalledWith('https://api.push.apple.com');
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        'apns-topic': topic,
        authorization: 'bearer signed',
      }),
    );
    expect(JSON.parse(end.mock.calls[0][0])).toEqual({
      aps: { alert: { title: payload.title, body: payload.body }, sound: 'default' },
      path: payload.path,
    });
    transport.onModuleDestroy();
    expect(session.destroy).toHaveBeenCalledTimes(1);
  },
);

it('shares a single OAuth exchange across concurrent Android deliveries and prunes only unregistered tokens', async () => {
  jest.spyOn(JwtService.prototype, 'sign').mockReturnValue('signed');
  const send = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ access_token: 'access' }))
    .mockResolvedValueOnce(Response.json({ name: 'ok' }))
    .mockResolvedValueOnce(
      Response.json({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 }),
    );
  const transport = makeTransport();
  const registration = {
    channel: 'fcm' as const,
    language: 'ar' as const,
    surface: 'provider' as const,
    address: 'a'.repeat(140),
  };
  const result = await Promise.all([
    transport.send(registration, payload),
    transport.send(registration, payload),
  ]);
  expect(result).toEqual(['sent', 'expired']);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[1][0]).toBe(
    'https://fcm.googleapis.com/v1/projects/example-project/messages:send',
  );
  expect(JSON.parse(String(send.mock.calls[1][1]?.body)).message).toEqual({
    token: registration.address,
    data: { path: payload.path },
    android: { ttl: '300s' },
    notification: { title: payload.title, body: payload.body },
  });
});
