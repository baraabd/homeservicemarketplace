import type { BidSummary } from '@homeservicemarketplace/contracts';
import { formatWorkDuration } from '../../../lib/format-work-duration';
import { isLegacyAmount } from '../../../lib/money/format-amount';
import { formatPrivacyDisplayName } from '../../../lib/privacy-name';
import { formatOffer } from '../../components/provider/bookings/booking-copy';
import type { Lang } from '../../i18n/translations';

export function describeQuote(bid: BidSummary, lang: Lang) {
  return {
    bid,
    name: formatPrivacyDisplayName(
      { displayName: bid.provider?.displayName ?? '' },
      { roleFallback: lang === 'ar' ? 'مزود الخدمة' : 'Provider' },
    ),
    ...formatOffer(bid.amount, bid.currency, bid.amountScale, bid.pricingType, lang),
    duration: formatWorkDuration(bid.responseTimeMinutes, lang),
  };
}
export type Quote = ReturnType<typeof describeQuote>;

/** Preserve the server's display order. An unknown scale is never comparable. */
export function comparableGroups(quotes: Quote[]) {
  const groups = new Map<string, Quote[]>();
  for (const quote of quotes) {
    const { pricingType, currency, amountScale } = quote.bid;
    if (isLegacyAmount(amountScale)) continue;
    const key = [pricingType, currency, amountScale].join('/');
    const group = groups.get(key);
    if (group) group.push(quote);
    else groups.set(key, [quote]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

/** A refetch may remove the offer while the customer is reviewing it. */
export function stillOffered(original: BidSummary, bids: BidSummary[]) {
  return bids.some(
    (candidate) =>
      candidate.id === original.id &&
      candidate.requestId === original.requestId &&
      candidate.provider.id === original.provider.id &&
      candidate.status === 'PENDING' &&
      candidate.amount === original.amount &&
      candidate.currency === original.currency &&
      candidate.amountScale === original.amountScale &&
      candidate.pricingType === original.pricingType &&
      candidate.responseTimeMinutes === original.responseTimeMinutes &&
      candidate.note === original.note,
  );
}
