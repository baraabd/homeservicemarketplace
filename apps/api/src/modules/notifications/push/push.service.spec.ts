import type { AppConfigService } from '../../../config/app-config.service';
import type { PushDeviceRepository } from '../../../infrastructure/persistence/notifications/push-device.repository';
import type { PushTransport } from './push-transport';
import { PushService } from './push.service';
import { parseRegistration } from './registration';
import { notificationRoute } from '@homeservicemarketplace/contracts';

const subscriber = { id: 'customer', sessionId: 'session', roles: [], jti: 'token' };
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
  await service.enroll(subscriber, token);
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
