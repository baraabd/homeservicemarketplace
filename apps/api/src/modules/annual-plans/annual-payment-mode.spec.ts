import type { AppConfigService } from '../../config/app-config.service';
import { annualPaymentMode, annualLedgerMode, annualSandboxEnabled } from './annual-payment-mode';

describe('annual deployment and ledger boundaries', () => {
  it.each([
    ['prod', 'production', false, 'DISABLED', 'LIVE'],
    ['prod', 'production', true, 'LIVE', 'LIVE'],
    ['prod', 'staging', true, 'DISABLED', 'LIVE'],
    ['staging', 'production', true, 'SANDBOX', 'SANDBOX'],
    ['dev', 'development', true, 'SANDBOX', 'SANDBOX'],
    ['test', 'test', false, 'SANDBOX', 'SANDBOX'],
    ['dev', 'production', false, 'DISABLED', 'LIVE'],
  ] as const)(
    'checks the %s / %s switch (%s) independently of purchased entitlements',
    (app, node, enabled, collection, ledger) => {
      const settings = {
        APP_ENV: app,
        NODE_ENV: node,
        MONEY_ANNUAL_SHAMCASH_LIVE_ENABLED: enabled,
      };
      const config = {
        get: (key: keyof typeof settings) => settings[key],
      } as unknown as AppConfigService;
      expect(annualPaymentMode(config)).toBe(collection);
      expect(annualLedgerMode(app, node)).toBe(ledger);
    },
  );
});

describe('annual simulation gate', () => {
  it.each([
    ['dev', 'development', true],
    ['test', 'test', true],
    ['dev', 'production', false],
    ['staging', 'production', false],
    ['staging', 'test', false],
    ['prod', 'development', false],
    ['prod', 'production', false],
    ['dev', 'staging', false],
    ['preview', 'development', false],
  ] as const)('checks both runtime labels for %s / %s', (app, node, expected) => {
    const runtime = jest.replaceProperty(process, 'env', {
      ...process.env,
      APP_ENV: app,
      NODE_ENV: node,
    });
    try {
      expect(annualSandboxEnabled()).toBe(expected);
      expect(annualSandboxEnabled({ get: () => 'production' } as unknown as AppConfigService)).toBe(
        false,
      );
    } finally {
      runtime.restore();
    }
  });
});
