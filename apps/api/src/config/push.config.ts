import { z } from 'zod';

const setting = z.string().trim().max(16_384).default('');

// No credentials are required for inbox + realtime delivery. Additional
// transports are enabled independently when their credentials are present.
export const pushFields = {
  PUSH_ENCRYPTION_KEY: setting.refine(
    (value) => !value || /^[A-Za-z0-9+/]{43}=$/u.test(value),
    'PUSH_ENCRYPTION_KEY must be 32 bytes encoded as base64',
  ),
  PUSH_VAPID_SUBJECT: setting,
  PUSH_VAPID_PUBLIC_KEY: setting,
  PUSH_VAPID_PRIVATE_KEY: setting,
  PUSH_APNS_TEAM_ID: setting,
  PUSH_APNS_KEY_ID: setting,
  PUSH_APNS_PRIVATE_KEY: setting,
  PUSH_APNS_SANDBOX: z.enum(['true', 'false']).default('false'),
  PUSH_FCM_PROJECT_ID: setting.refine((value) => !value || /^[a-z][a-z0-9-]{4,29}$/u.test(value)),
  PUSH_FCM_CLIENT_EMAIL: setting,
  PUSH_FCM_PRIVATE_KEY: setting,
};
