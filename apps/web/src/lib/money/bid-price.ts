import {
  APPROVED_CURRENCY_SCALES,
  AmountUnitError,
  LAUNCH_CURRENCY,
  isApprovedCurrency,
  parseApprovedBidAmount,
  type ApprovedCurrency,
} from '@homeservicemarketplace/contracts';
import { localMarketSimulation } from '../../runtime/commercial-market';

interface QuotePrice {
  currency?: string;
  amountScale?: number | null;
}

/** Never relabel a foreign price or infer the scale of a legacy offer. */
export function canQuote(price: QuotePrice): price is QuotePrice & { currency: ApprovedCurrency } {
  return (
    isApprovedCurrency(price.currency) &&
    price.amountScale === APPROVED_CURRENCY_SCALES[price.currency] &&
    (price.currency === LAUNCH_CURRENCY || localMarketSimulation())
  );
}

/** Existing contracts and local fixtures are independent of new booking rules. */
export function visibleBid(bid: QuotePrice & { status: string }): boolean {
  return bid.status !== 'PENDING' || localMarketSimulation() || canQuote(bid);
}

/**
 * K02 — the server's exact bid rule (parseApprovedBidAmount), run in the
 * form for an early message. Returns the refusal code, or null when the
 * decimal is acceptable. The server re-checks; this never decides alone.
 */
export function bidPriceError(value: string, currency: string): AmountUnitError['code'] | null {
  try {
    parseApprovedBidAmount(value, currency);
    return null;
  } catch (err) {
    if (err instanceof AmountUnitError) return err.code;
    throw err;
  }
}
