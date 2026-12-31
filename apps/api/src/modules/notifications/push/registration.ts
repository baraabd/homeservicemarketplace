import { z } from 'zod';
import type { PushRegistration } from '@homeservicemarketplace/contracts';
import { AppError } from '../../../shared/errors/app-error';

// Only known provider authorities and subscription paths, both on enrolment
// and immediately before dispatch. No arbitrary HTTPS fetch or redirects.
const webEndpoint =
  /^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm|wp)\/send|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com\/w\/?[a-z0-9-]*)\/[A-Za-z0-9_=:.-]{16,2048}$/u;
const base = { language: z.enum(['ar', 'en']) };
// 'both' is a delivery capability of the shared client, never a role grant.
// Keep validating sealed registrations from the two previous native builds.
const surface = z.enum(['seeker', 'provider', 'both']);
const upgrade = z.strictObject({ channel: z.enum(['apns', 'fcm']) });

export function parseUpgrade(value: unknown) {
  const result = upgrade.safeParse(value);
  if (!result.success) throw new AppError('VALIDATION_ERROR', 'Invalid push channel.', 400);
  return result.data.channel;
}

const registration = z.discriminatedUnion('channel', [
  z.strictObject({
    ...base,
    channel: z.literal('web'),
    surface: z.literal('both'),
    address: z.string().max(2200).regex(webEndpoint),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/u),
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/u),
  }),
  z.strictObject({
    ...base,
    channel: z.literal('apns'),
    surface,
    address: z.string().regex(/^[a-fA-F0-9]{64}$/u),
  }),
  z.strictObject({
    ...base,
    channel: z.literal('fcm'),
    surface,
    address: z.string().regex(/^[A-Za-z0-9_:-]{32,4096}$/u),
  }),
]);

export function parseRegistration(value: unknown): PushRegistration {
  const result = registration.safeParse(value);
  if (!result.success) throw new AppError('VALIDATION_ERROR', 'Invalid registration.', 400);
  return result.data;
}

export type PushPayload = { title: string; body: string; path: string };

export function pushPayload(path: string, arabic: boolean, arrival: boolean): PushPayload {
  const body = path.includes('/messages/')
    ? arabic
      ? 'لديك رسالة جديدة'
      : 'You have a new message'
    : arrival
      ? arabic
        ? 'بدأ المهني العمل على طلبك'
        : 'Your technician has started work'
      : arabic
        ? 'لديك تحديث على طلبك'
        : 'Your order has an update';
  return { title: arabic ? 'بأمرك' : 'BAmrak', body, path };
}
