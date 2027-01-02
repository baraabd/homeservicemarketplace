import type { AppConfigService } from '../../config/app-config.service';

/** Independent of the rollout switch: stopping sales must not take away a paid term.
 * The label follows the same deployment environment that Nest loads at startup. */
export function annualLedgerMode(
  app = process.env.APP_ENV,
  node = process.env.NODE_ENV,
): 'LIVE' | 'SANDBOX' {
  if (app === 'prod' || (node === 'production' && app !== 'staging')) return 'LIVE';
  return 'SANDBOX';
}

/** A restored database alone must not enable real collection on another deployment. */
export function annualPaymentMode(config: AppConfigService): 'DISABLED' | 'SANDBOX' | 'LIVE' {
  const app = config.get('APP_ENV');
  const node = config.get('NODE_ENV');
  const mode = annualLedgerMode(app, node);
  if (
    mode === 'LIVE' &&
    (node === 'staging' || config.get('MONEY_ANNUAL_SHAMCASH_LIVE_ENABLED') !== true)
  )
    return 'DISABLED';
  return mode;
}

export { localSimulationsAllowed as annualSandboxEnabled } from '../../config/commercial-market';
