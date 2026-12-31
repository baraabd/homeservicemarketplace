import type { AppConfigService } from '../../../config/app-config.service';
import type { PushDeviceRepository } from '../../../infrastructure/persistence/notifications/push-device.repository';
import type { PushTransport } from './push-transport';
import { PushService } from './push.service';
import { parseRegistration } from './registration';
import { notificationRoute } from '@homeservicemarketplace/contracts';

const subscriber = { id: 'customer', sessionId: 'session', roles: [], jti: 'token' };
const mobile = { ...subscriber, clientKind: 'MOBILE' as const };
const registration = {
  channel: 'web',
  surface: 'both',
  language: 'ar',
  auth: 'a'.repeat(22),
  p256dh: 'B'.repeat(87),
  address: 'https://fcm.googleapis.com/fcm/send/abcdefghijklmno_123456',
};

function fixture(enabled = true) {
  const config = {
    get: (key: string) =>
      enabled && key === 'PUSH_ENCRYPTION_KEY'
        ? Buffer.alloc(32, 42).toString('base64')
        : undefined,
  };
  const devices = {
    session: jest.fn().mockResolvedValue('family'),
    save: jest.fn(),
    customerRegistration: jest.fn(),
    upgrade: jest.fn(),
    active: jest.fn(),
    remove: jest.fn(),
  };
  const transport = { available: () => true, send: jest.fn().mockResolvedValue('sent') };
  const service = new PushService(
    config as unknown as AppConfigService,
    devices as unknown as PushDeviceRepository,
    transport as unknown as PushTransport,
  );
  return { devices, transport, service };
}

it.each([
  'http://fcm.googleapis.com/fcm/send/abcdefghijklmno_123456',
  'https://localhost/push/abcdefghijklmno_123456',
  'https://fcm.googleapis.com.evil.example/fcm/send/abcdefghijklmno_123456',
  'https://fcm.googleapis.com@evil.example/fcm/send/abcdefghijklmno_123456',
  'https://web.push.apple.com:444/abcdefghijklmno_123456',
  'https://web.push.apple.com/abcdefghijklmno_123456?secret=x',
])('rejects untrusted delivery URL %s', (address) => {
  expect(() => parseRegistration({ ...registration, address })).toThrow('Invalid registration');
});

it('refuses identity injection, arbitrary native tokens, and unconfigured channels', async () => {
  expect(() => parseRegistration({ ...registration, userId: 'foreign' })).toThrow();
  expect(() =>
    parseRegistration({ channel: 'apns', surface: 'provider', language: 'en', address: '../bad' }),
  ).toThrow();
  expect(notificationRoute('/admin/bookings/123')).toBeNull();
  const { service, devices } = fixture(false);
  await expect(service.enroll(subscriber, registration)).rejects.toMatchObject({ status: 503 });
  service.publish(subscriber.id, '/home/bookings/123');
  expect(devices.active).not.toHaveBeenCalled();
});

it('seals tokens and routes to the committed recipient, discarding expired devices', async () => {
  const { service, devices, transport } = fixture();
  await service.enroll(subscriber, registration);
  const row = { ...devices.save.mock.calls[0][0], updatedAt: new Date() };
  expect(row.userId).toBe(subscriber.id);
  expect(Buffer.from(row.envelope).toString()).not.toContain(registration.address);
  devices.active.mockResolvedValue([row]);
  transport.send.mockResolvedValue('expired');
  service.publish(subscriber.id, '/home/messages/room');
  await new Promise((resolve) => setImmediate(resolve));
  expect(devices.active).toHaveBeenCalledWith(subscriber.id, 'seeker');
  expect(transport.send).toHaveBeenCalledWith(registration, {
    title: 'بأمرك',
    body: 'لديك رسالة جديدة',
    path: '/home/messages/room',
  });
  expect(devices.remove).toHaveBeenCalledWith(subscriber.id, 'family', row.id, row.updatedAt);
});

it('sends an arrival to booking details and never includes chat text or account information', async () => {
  const { service, devices, transport } = fixture();
  const token = { channel: 'fcm', surface: 'seeker', language: 'en', address: 'a'.repeat(32) };
  await service.enroll(mobile, token, 'header');
  devices.active.mockResolvedValue([devices.save.mock.calls[0][0]]);
  service.publish(subscriber.id, '/provider/bookings/no');
  service.publish(subscriber.id, '/home/bookings/yes', true);
  service.publish(subscriber.id, '//another.origin/');
  await new Promise((resolve) => setImmediate(resolve));
  expect(transport.send).toHaveBeenCalledTimes(1);
  expect(transport.send).toHaveBeenCalledWith(token, {
    title: 'Bamrak',
    body: 'Your technician has started work',
    path: '/home/bookings/yes',
  });
});

it.each(['apns', 'fcm'])(
  'binds one %s registration to both routed experiences',
  async (channel) => {
    const { service, devices, transport } = fixture();
    const token = { channel, surface: 'both', language: 'ar', address: 'a'.repeat(64) };
    await expect(service.enroll(subscriber, token, 'header')).rejects.toMatchObject({
      status: 403,
    });
    await expect(service.enroll(mobile, token, 'cookie')).rejects.toMatchObject({ status: 403 });
    await expect(
      service.enroll(mobile, { ...token, surface: 'admin' }, 'header'),
    ).rejects.toMatchObject({ status: 400 });
    expect(devices.save).not.toHaveBeenCalled();
    await service.enroll(mobile, token, 'header');
    const row = devices.save.mock.calls[0][0];
    expect(row).toMatchObject({ userId: mobile.id, familyId: 'family', surface: 'both' });
    devices.active.mockResolvedValue([row]);
    service.publish(mobile.id, '/provider/bids/first');
    service.publish(mobile.id, '/home/requests/second');
    service.publish(mobile.id, '/technical/incidents');
    await new Promise((resolve) => setImmediate(resolve));
    expect(devices.active.mock.calls).toEqual([
      [mobile.id, 'provider'],
      [mobile.id, 'seeker'],
    ]);
    expect(transport.send).toHaveBeenCalledTimes(2);
    expect(transport.send).toHaveBeenCalledWith(
      token,
      expect.objectContaining({ path: '/provider/bids/first' }),
    );
    expect(transport.send).toHaveBeenCalledWith(
      token,
      expect.objectContaining({ path: '/home/requests/second' }),
    );
  },
);

it('upgrades a customer token in place without trusting client-supplied identity or endpoint', async () => {
  const { service, devices, transport } = fixture();
  const token = { channel: 'apns', surface: 'seeker', language: 'ar', address: 'f'.repeat(64) };
  const input = { channel: token.channel };
  await expect(service.upgrade(subscriber, input, 'header')).rejects.toMatchObject({ status: 403 });
  await expect(service.upgrade(mobile, input, 'cookie')).rejects.toMatchObject({ status: 403 });
  await expect(service.upgrade(mobile, token, 'header')).rejects.toMatchObject({ status: 400 });
  await expect(service.upgrade(mobile, { channel: 'web' }, 'header')).rejects.toMatchObject({
    status: 400,
  });
  expect(devices.customerRegistration).not.toHaveBeenCalled();
  await service.upgrade(mobile, input, 'header');
  expect(devices.customerRegistration).toHaveBeenCalledWith(mobile.id, 'family', 'apns');
  expect(devices.save).not.toHaveBeenCalled();
  expect(devices.upgrade).not.toHaveBeenCalled();

  await service.enroll(mobile, token, 'header');
  const row = { ...devices.save.mock.calls[0][0], updatedAt: new Date() };
  devices.customerRegistration.mockResolvedValueOnce({ ...row, familyId: 'replaced' });
  await service.upgrade(mobile, input, 'header');
  expect(devices.upgrade).not.toHaveBeenCalled();
  devices.customerRegistration.mockResolvedValueOnce(row);
  await service.upgrade(mobile, input, 'header');
  expect(devices.upgrade).toHaveBeenCalledWith(row, expect.any(Uint8Array));
  const envelope = devices.upgrade.mock.calls[0][1];
  expect(Buffer.from(envelope).toString()).not.toContain(token.address);
  devices.active.mockResolvedValue([{ ...row, surface: 'both', envelope }]);
  service.publish(mobile.id, '/provider/bids/first');
  await new Promise((resolve) => setImmediate(resolve));
  expect(transport.send).toHaveBeenCalledWith(
    { ...token, surface: 'both' },
    expect.objectContaining({ path: '/provider/bids/first' }),
  );
});
