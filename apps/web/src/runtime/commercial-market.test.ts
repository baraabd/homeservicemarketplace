import { afterEach, describe, expect, it, vi } from 'vitest';
import { canQuote } from '../lib/money/bid-price';
import { acceptsServiceCountry, localMarketSimulation } from './commercial-market';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('commercial market', () => {
  it.each([
    ['localhost', 'http://127.0.0.1:4010', true],
    ['127.0.0.1', 'https://api.example.com', true],
    ['[::1]', 'http://localhost:4000', true],
    ['localhost', 'https://api.bamrak.com', false],
    ['localhost', 'https://api.example.com.evil.test', false],
    ['localhost', 'https://api.bamrak.com@localhost', false],
    ['localhost', 'not-an-origin', false],
    ['bamrak.com', 'https://api.example.com', false],
    ['staging.bamrak.com', 'http://127.0.0.1:4000', false],
    ['bamrak.com', 'https://api.bamrak.com', false],
  ] as const)(
    'scopes simulations to local pages with isolated APIs (%s, %s)',
    (hostname, api, local) => {
      vi.stubGlobal('location', { hostname });
      vi.stubEnv('VITE_API_URL', api);
      expect(localMarketSimulation()).toBe(local);
      expect(acceptsServiceCountry('SA')).toBe(local);
      expect(acceptsServiceCountry('SY')).toBe(true);
      expect(canQuote({ currency: 'SAR', amountScale: 2 })).toBe(local);
      expect(canQuote({ currency: 'SYP', amountScale: 2 })).toBe(true);
      expect(canQuote({ currency: 'SYP', amountScale: null })).toBe(false);
      expect(canQuote({ currency: 'SYP', amountScale: 0 })).toBe(false);
      expect(canQuote({ currency: 'USD', amountScale: 2 })).toBe(false);
    },
  );
});
