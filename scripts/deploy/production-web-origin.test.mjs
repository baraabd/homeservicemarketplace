import test from 'node:test';
import assert from 'node:assert/strict';
import { productionWebOrigin } from './production-web-origin.mjs';

const production = { DEPLOY_TARGET: 'production', HSM_WEB_ORIGIN: 'https://findservice.site' };

test('only a production build uses the validated production custom origin', () => {
  assert.equal(productionWebOrigin(production, 'build'), production.HSM_WEB_ORIGIN);
  assert.equal(
    productionWebOrigin({ ...production, VERCEL_ENV: 'production' }, 'build'),
    production.HSM_WEB_ORIGIN,
  );
});

for (const [name, env, command] of [
  ['local development', production, 'serve'],
  ['ordinary CI build', {}, 'build'],
  ['staging build', { ...production, DEPLOY_TARGET: 'staging' }, 'build'],
  [
    'Vercel preview with inherited production values',
    { ...production, VERCEL_ENV: 'preview' },
    'build',
  ],
  ['Vercel development', { ...production, VERCEL_ENV: 'development' }, 'build'],
  ['explicit empty Vercel environment', { ...production, VERCEL_ENV: '' }, 'build'],
]) {
  test(`${name} cannot inherit a browser redirect from exposed env`, () => {
    assert.equal(
      productionWebOrigin(
        { ...env, VITE_CANONICAL_WEB_ORIGIN: 'https://untrusted.example' },
        command,
      ),
      '',
    );
  });
}

for (const origin of [
  undefined,
  '',
  'http://findservice.site',
  'https://findservice.site/',
  'https://findservice.site/login',
  'https://user:password@findservice.site',
  'https://findservice.site?next=other',
  'https://findservice.site#other',
  'https://localhost',
  'https://sub.localhost',
  'https://127.0.0.1',
  'https://vercel.app',
  'https://production.vercel.app',
  'https://findservice.site:444',
]) {
  test(`production rejects an invalid canonical configuration (${String(origin).split('@').at(-1)})`, () => {
    assert.throws(
      () => productionWebOrigin({ ...production, HSM_WEB_ORIGIN: origin }, 'build'),
      /HSM_WEB_ORIGIN/u,
    );
  });
}

test('an exposed override never replaces the trusted release origin', () => {
  assert.equal(
    productionWebOrigin(
      { ...production, VITE_CANONICAL_WEB_ORIGIN: 'https://untrusted.example' },
      'build',
    ),
    production.HSM_WEB_ORIGIN,
  );
});
