import { assertServerEnvironment, assertTarget, ReviewError } from './isolation';

const env = {
  STORE_REVIEW_ONLY: 'isolated',
  APP_ENV: 'test',
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://hsm_store_review:placeholder@127.0.0.1:55458/hsm_store_review',
  REDIS_HOST: '127.0.0.1',
  REDIS_PORT: '6388',
};

it('accepts only an explicit isolated review target', () => {
  expect(assertTarget(env)).toEqual(env.DATABASE_URL);
});

it.each([
  { APP_ENV: 'prod' },
  { NODE_ENV: 'production' },
  { APP_ENV: 'staging' },
  { STORE_REVIEW_ONLY: undefined },
  { REDIS_HOST: 'example.com' },
  { REDIS_PORT: '6379' },
  { REDIS_URL: 'redis://example.com' },
  { DATABASE_URL: env.DATABASE_URL.replace('127.0.0.1', 'example.com') },
  { DATABASE_URL: env.DATABASE_URL.replace('55458', '5432') },
  { DATABASE_URL: env.DATABASE_URL.replace('hsm_store_review:', 'postgres:') },
  { DATABASE_URL: env.DATABASE_URL.replace('/hsm_store_review', '/default') },
  { DATABASE_URL: env.DATABASE_URL + '?host=example.com' },
  { DATABASE_URL: env.DATABASE_URL + '#fragment' },
  { DATABASE_URL: undefined },
])('fails closed without connecting for invalid configuration %#', (overrides) => {
  expect(() => assertTarget({ ...env, ...overrides })).toThrow(ReviewError);
});

it.each([
  'STORE_REST_KEY',
  'STORE_WEBHOOK_TOKEN',
  'STORE_CATALOG',
  'STRIPE_SECRET_KEY',
  'SMTP_HOST',
  'CORS_ORIGINS',
])('refuses a live service or untrusted origin in %s', (key) => {
  expect(() =>
    assertServerEnvironment({
      ...env,
      FRONTEND_URL: 'http://127.0.0.1:5173',
      STORAGE_DRIVER: 'local',
      RESTRICTED_STORAGE_DIR: '/tmp/store-review',
      [key]: 'untrusted',
    }),
  ).toThrow(ReviewError);
});
