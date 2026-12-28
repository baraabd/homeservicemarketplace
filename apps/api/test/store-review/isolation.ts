import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { MailEnvelopeCipher } from '../../src/infrastructure/mail/mail-envelope.cipher';

export const customer = {
  id: 'store-review-customer',
  email: 'customer@store-review.example.test',
  firstName: 'Lina',
  lastName: 'Demo',
  roles: ['customer'],
} as const;
export const professional = {
  id: 'store-review-professional',
  email: 'professional@store-review.example.test',
  firstName: 'Sami',
  lastName: 'Demo',
  roles: ['customer', 'provider'],
} as const;
export const reviewers = [customer, professional] as const;
export type Reviewer = (typeof reviewers)[number];
export const marker = 'store-review:v1';
export const nativeOrigins = ['capacitor://localhost', 'https://localhost'];
export const loginKey = (person: Reviewer) => marker + ':' + person.id;

export class ReviewError extends Error {}

export function assertTarget(env: NodeJS.ProcessEnv): string {
  const fail = () =>
    new ReviewError('Use an isolated hsm_store_review database and Redis on loopback.');
  if (
    env.NODE_ENV !== 'test' ||
    env.APP_ENV !== 'test' ||
    env.STORE_REVIEW_ONLY !== 'isolated' ||
    env.REDIS_HOST !== '127.0.0.1' ||
    !/^\d{4,5}$/.test(env.REDIS_PORT ?? '') ||
    Number(env.REDIS_PORT) === 6379 ||
    Number(env.REDIS_PORT) > 65535 ||
    env.REDIS_URL ||
    env.RAILWAY_ENVIRONMENT ||
    env.CI === 'true'
  )
    throw fail();
  let db: URL;
  try {
    db = new URL(env.DATABASE_URL ?? '');
  } catch {
    throw fail();
  }
  if (
    db.protocol !== 'postgresql:' ||
    db.hostname !== '127.0.0.1' ||
    db.pathname !== '/hsm_store_review' ||
    !db.port ||
    db.port === '5432' ||
    db.username !== 'hsm_store_review' ||
    !db.password ||
    db.search ||
    db.hash ||
    db.href !== env.DATABASE_URL
  )
    throw fail();
  return db.href;
}

/** Never let application configuration inherit credentials from a working checkout. */
export function assertServerEnvironment(env: NodeJS.ProcessEnv): void {
  if (['.env', '.env.local', '../../.env', '../../.env.local'].some((path) => existsSync(path)))
    throw new ReviewError(
      'Run the review server in a clean directory without application env files.',
    );
  if (
    !env.FRONTEND_URL ||
    env.COOKIE_DOMAIN ||
    (env.CORS_ORIGINS &&
      env.CORS_ORIGINS.split(',').some((origin) => !nativeOrigins.includes(origin.trim()))) ||
    env.STORAGE_DRIVER !== 'local' ||
    !env.RESTRICTED_STORAGE_DIR ||
    !isAbsolute(env.RESTRICTED_STORAGE_DIR) ||
    Object.entries(env).some(
      ([name, value]) =>
        value &&
        /^(STORE_(?!REVIEW_)|SMTP_HOST|WHATSAPP_|STRIPE_|B2_|PUSH_|VAPID_|FCM_|APNS_|S3_|MONGODB_URI|OTEL_EXPORTER_|SENTRY_DSN)/.test(
          name,
        ),
    )
  )
    throw new ReviewError(
      'Review requires isolated local storage, one frontend origin and no external integrations.',
    );
  const url = new URL(env.FRONTEND_URL);
  const local = url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (
    url.origin !== env.FRONTEND_URL ||
    (!local && (url.protocol !== 'https:' || env.COOKIE_SECURE !== 'true'))
  )
    throw new ReviewError('Set an exact HTTPS origin with secure cookies or use local loopback.');
}

export async function assertDatabase(tx: PrismaTx): Promise<void> {
  const [db] = await tx.$queryRaw<{ valid: boolean }[]>`
    SELECT current_database() = 'hsm_store_review' AND current_user = 'hsm_store_review'
      AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AS valid
    FROM pg_roles WHERE rolname = current_user`;
  if (!db?.valid) throw new ReviewError('Review database identity check failed.');
}

export function codeCipher() {
  const key = process.env.STORE_REVIEW_CODE_KEY;
  if (!key || key === process.env.JWT_ACCESS_SECRET)
    throw new ReviewError('Missing dedicated code encryption key.');
  return MailEnvelopeCipher.fromBase64(key);
}

export async function readLoginCode(tx: PrismaTx, person: Reviewer): Promise<string> {
  const key = loginKey(person);
  const stored = await tx.platformSetting.findUnique({ where: { key } });
  if (typeof stored?.value === 'string') {
    const record = codeCipher().open(key, Buffer.from(stored.value, 'base64'));
    if (
      record?.to === person.email &&
      typeof record.vars === 'string' &&
      /^\d{6}$/.test(record.vars)
    )
      return record.vars;
  }
  throw new ReviewError('Missing or invalid review credentials.');
}

export async function assertActive(tx: PrismaTx) {
  const state = await tx.platformSetting.findUnique({ where: { key: marker } });
  if (state?.value !== 'active')
    throw new ReviewError('Provision an isolated review database first.');
  if ((await tx.user.count()) !== reviewers.length)
    throw new ReviewError('Unexpected users in review database.');
  for (const person of reviewers) {
    await assertReviewer(tx, person);
    await readLoginCode(tx, person);
  }
}

export async function assertReviewer(tx: PrismaTx, person: Reviewer) {
  const user = await tx.user.findUnique({
    where: { id: person.id },
    include: { userRoles: { include: { role: true } } },
  });
  if (
    !user ||
    user.email !== person.email ||
    user.deletedAt ||
    user.status !== 'ACTIVE' ||
    !user.isActive ||
    user.mfaEnabled ||
    user.phoneNumber ||
    !user.emailVerifiedAt ||
    !user.passwordHash ||
    user.userRoles.length !== person.roles.length ||
    !person.roles.every((name) =>
      user.userRoles.some((entry) => entry.role.name === name && !entry.role.deletedAt),
    )
  )
    throw new ReviewError('Review identity changed. Stop the instance and investigate.');
  return user;
}
