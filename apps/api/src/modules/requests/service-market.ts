import type { ServiceRequest } from '@homeservicemarketplace/database';
import { enforceSyrianMarket, SYRIAN_SERVICE_MARKET } from '../../config/commercial-market';
import { AppError } from '../../shared/errors/app-error';

type ServiceMarket = Pick<ServiceRequest, 'countryCode' | 'currency'>;

/** Only for new work. Existing requests and agreements retain their stored
 * currency, even when their market is no longer open for new business. */
export function isQuotableMarket(market: ServiceMarket): boolean {
  return (
    !enforceSyrianMarket() ||
    (market.countryCode === SYRIAN_SERVICE_MARKET.countryCode &&
      market.currency === SYRIAN_SERVICE_MARKET.currency)
  );
}

export function requireQuotableMarket(market: ServiceMarket): void {
  if (!isQuotableMarket(market)) {
    throw new AppError('CONFLICT', 'Create a new request in Syria priced in Syrian pounds.', 409, {
      reason: 'REQUEST_CURRENCY_MISMATCH',
      currency: SYRIAN_SERVICE_MARKET.currency,
    });
  }
}
