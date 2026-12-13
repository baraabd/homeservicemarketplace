import type { AppConfigService } from '../../config/app-config.service';
import { annualPaymentMode, annualLedgerMode } from './annual-payment-mode';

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
