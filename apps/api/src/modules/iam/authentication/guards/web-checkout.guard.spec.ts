import type { ExecutionContext } from '@nestjs/common';

import type { AppConfigService } from '../../../../config/app-config.service';
import { WebCheckoutGuard } from './web-checkout.guard';

const browser = 'https://app.example.test';
const shell = 'https://localhost';
const ios = 'capacitor://localhost';
function canCheckout(
  clientKind: string | undefined,
  authTransport: string | undefined,
  headers: Record<string, string> = {},
  isProduction = true,
) {
  const values: Record<string, unknown> = {
    FRONTEND_URL: browser,
    CORS_ORIGINS: [shell, ios, 'https://provider.example.test'],
  };
  const guard = new WebCheckoutGuard({
    get: (name: string) => values[name],
    isProduction,
  } as AppConfigService);
  const request = { user: { clientKind }, authTransport, header: (key: string) => headers[key] };
  return guard.canActivate({
    switchToHttp: () => ({ getRequest: () => request }),
  } as ExecutionContext);
}

describe('WebCheckoutGuard', () => {
  it('allows the issuing browser cookie with or without a same-origin hint', () => {
    expect(canCheckout('WEB', 'cookie')).toBe(true);
    expect(canCheckout('WEB', 'cookie', { origin: browser, 'x-client-kind': 'web' })).toBe(true);
    expect(canCheckout('WEB', 'cookie', { origin: 'https://provider.example.test' })).toBe(true);
  });

  it.each([
    ['MOBILE', 'header'],
    ['MOBILE', 'cookie'],
    ['WEB', 'header'],
    ['WEB', undefined],
    [undefined, 'cookie'],
    ['OTHER', 'cookie'],
  ])('does not trust a web hint for a %s session presented by %s', (kind, transport) => {
    expect(canCheckout(kind, transport, { origin: browser, 'x-client-kind': 'web' })).toBe(false);
  });

  it.each([shell, ios, 'null', 'https://elsewhere.test', 'file://local', 'http://localhost:5173'])(
    'rejects a conflicting or untrusted origin %s',
    (origin) => expect(canCheckout('WEB', 'cookie', { origin })).toBe(false),
  );

  it('keeps ephemeral browser origins local to development', () => {
    expect(canCheckout('WEB', 'cookie', { origin: 'http://127.0.0.1:5324' }, false)).toBe(true);
    expect(canCheckout('WEB', 'cookie', { origin: shell }, false)).toBe(false);
  });

  it.each([
    ['x-client-kind', 'mobile'],
    ['x-client-kind', 'native'],
    ['x-client-kind', ''],
    ['x-client-kind', 'web, mobile'],
    ['authorization', 'other'],
    ['x-refresh-token', 'other'],
  ])('denies a contradictory %s header', (key, value) => {
    expect(canCheckout('WEB', 'cookie', { [key]: value })).toBe(false);
  });
});
