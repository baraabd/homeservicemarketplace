/** Public, inert destinations the two signed-in experiences can open.
 * Keep payloads path-only. Query strings, encoded paths, admin and auth
 * endpoints never belong in an external notification. */
const destination =
  /^\/(?:(?:home|provider)\/(?:bookings|messages)\/[A-Za-z0-9_-]{1,128}|home\/requests\/[A-Za-z0-9_-]{1,128}(?:\/bids(?:\/[A-Za-z0-9_-]{1,128})?)?|provider\/bids\/[A-Za-z0-9_-]{1,128}|provider\/requests\/[A-Za-z0-9_-]{1,64})$/u;

export function notificationRoute(value: unknown): string | null {
  return typeof value === 'string' && destination.test(value) ? value : null;
}

export type PushChannel = 'web' | 'apns' | 'fcm';

export type PushRegistration = {
  channel: PushChannel;
  surface: 'seeker' | 'provider' | 'both';
  language: 'ar' | 'en';
  address: string;
  auth?: string;
  p256dh?: string;
};

export interface PushStatus {
  enabled: boolean;
  available: boolean;
  applicationServerKey?: string;
}
