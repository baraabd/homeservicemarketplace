import type { ProviderActivityRecord } from '@homeservicemarketplace/contracts';
import type { Prisma } from '@homeservicemarketplace/database';

// Use exactly the same fields for a direct notification link and the provider's
// activity list. No address, free text, contact or media fields leave this read model.
const category = { select: { labelAr: true, labelEn: true } } as const;
const facts = { id: true, publicCode: true, createdAt: true, status: true } as const;
const job = {
  ...facts,
  requestId: true,
  currency: true,
  amountScale: true,
  request: { select: { category, publicCode: true } },
} as const;

export const marketplaceSelect = {
  requests: { ...facts, category },
  bookings: { ...job, priceAmount: true },
  bids: { ...job, amount: true },
} as const;

export type MarketplaceKind = keyof typeof marketplaceSelect;
type Row =
  | Prisma.ServiceRequestGetPayload<{ select: typeof marketplaceSelect.requests }>
  | Prisma.BookingGetPayload<{ select: typeof marketplaceSelect.bookings }>
  | Prisma.BidGetPayload<{ select: typeof marketplaceSelect.bids }>;

export function marketplaceRecord(
  row: Row,
): Extract<ProviderActivityRecord, { kind: MarketplaceKind }> {
  const base = {
    id: row.id,
    publicCode: row.publicCode,
    createdAt: row.createdAt.toISOString(),
    status: row.status,
  };
  if ('category' in row) {
    return { ...base, kind: 'requests', requestId: row.id, category: row.category };
  }
  return {
    ...base,
    kind: 'amount' in row ? 'bids' : 'bookings',
    requestId: row.requestId,
    requestCode: row.request.publicCode,
    category: row.request.category,
    currency: row.currency,
    amountScale: row.amountScale,
    amount: 'amount' in row ? row.amount : row.priceAmount,
  };
}
