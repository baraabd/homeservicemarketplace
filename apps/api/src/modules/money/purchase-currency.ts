import type { AppConfigService } from '../../config/app-config.service';
import { enforceSyrianMarket, SYRIAN_SERVICE_MARKET } from '../../config/commercial-market';

// Scope sales only. Historical statements, cancellations and refunds must
// keep the currency of the original obligation.
export function purchaseCurrencyWhere() {
  return enforceSyrianMarket() ? { currency: SYRIAN_SERVICE_MARKET.currency } : {};
}

export function isPurchaseCurrency(currency: string, config?: AppConfigService): boolean {
  return currency === SYRIAN_SERVICE_MARKET.currency || !enforceSyrianMarket(config);
}
