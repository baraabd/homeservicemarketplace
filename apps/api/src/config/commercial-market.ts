import { LAUNCH_MARKET } from '@homeservicemarketplace/contracts';
import type { AppConfigService } from './app-config.service';

export const SYRIAN_SERVICE_MARKET = Object.freeze({
  countryCode: LAUNCH_MARKET.countryCode,
  currency: LAUNCH_MARKET.currency,
} as const);

/** Multiple markets are for local simulations only. A staging database may
 * contain foreign fixtures, but a restore must never enable those offers. */
export function localSimulationsAllowed(config?: AppConfigService): boolean {
  const local = (app: string | undefined, node: string | undefined) =>
    (app === 'dev' || app === 'test' || app === undefined) &&
    (node === 'development' || node === 'test');
  return (
    local(process.env.APP_ENV, process.env.NODE_ENV) &&
    (!config || local(config.get('APP_ENV'), config.get('NODE_ENV')))
  );
}

/** Applies to new commercial activity. Historical amounts retain their own units. */
export function enforceSyrianMarket(config?: AppConfigService): boolean {
  return !localSimulationsAllowed(config);
}

export function salesAllowedIn(countryCode: string, config?: AppConfigService): boolean {
  return countryCode === SYRIAN_SERVICE_MARKET.countryCode || !enforceSyrianMarket(config);
}
