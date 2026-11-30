import { describe, expect, it } from 'vitest';
import { canonicalProductionDestination } from './canonical-web-origin';

const origin = 'https://findservice.site';
const deployment = 'https://homeservicemarketplace-fixture.vercel.app';

describe('production canonical web origin', () => {
  it('retains the exact route, query and fragment when leaving the deployment hostname', () => {
    expect(
      canonicalProductionDestination(`${deployment}/login?from=%2Fprovider&tab=active#otp`, origin),
    ).toBe(`${origin}/login?from=%2Fprovider&tab=active#otp`);
  });

  it('cannot treat an incoming double-slash path or redirect query as a new destination host', () => {
    expect(
      canonicalProductionDestination(
        `${deployment}//attacker.example/login?next=https%3A%2F%2Fattacker.example#otp`,
        origin,
      ),
    ).toBe(`${origin}//attacker.example/login?next=https%3A%2F%2Fattacker.example#otp`);
  });

  it.each([
    `${origin}/login`,
    'https://other-custom.example/login',
    'http://localhost:5173/login',
    'https://localhost/login',
    'http://127.0.0.1:5173/login',
    'https://app.staging.example/login',
    'https://hsm.vercel.app.attacker.example/login',
    'http://hsm.vercel.app/login',
    'https://hsm.vercel.app:444/login',
    'not a URL',
  ])('leaves an ineligible current URL untouched: %s', (current) => {
    expect(canonicalProductionDestination(current, origin)).toBeNull();
  });

  it.each([
    undefined,
    '',
    'http://findservice.site',
    'https://findservice.site/',
    'https://findservice.site/path',
    'https://findservice.site?next=other',
    'https://findservice.site#otp',
    'https://user:password@findservice.site',
    'https://localhost',
    'https://sub.localhost',
    'https://127.0.0.1',
    'https://vercel.app',
    'https://other.vercel.app',
    'https://findservice.site:444',
    'not a URL',
  ])('does not redirect without a safe canonical build value: %s', (canonical) => {
    expect(canonicalProductionDestination(`${deployment}/select`, canonical)).toBeNull();
  });
});
