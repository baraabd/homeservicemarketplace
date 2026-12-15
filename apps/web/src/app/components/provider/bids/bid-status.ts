import type {
  BidStatus,
  ListMyBidsResponse,
  MyBidSummary,
} from '@homeservicemarketplace/contracts';
import { CircleCheck, CircleX, Clock3, Undo2 } from 'lucide-react';

export const BID_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN'] as const;

export const BID_DISPLAY = {
  PENDING: {
    icon: Clock3,
    tint: 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
    color: '#f59e0b',
    en: 'Pending',
    ar: 'قيد الانتظار',
    empty: { en: 'No pending bids', ar: 'لا توجد عروض قيد الانتظار' },
  },
  ACCEPTED: {
    icon: CircleCheck,
    tint: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
    color: '#10b981',
    en: 'Accepted',
    ar: 'مقبول',
    empty: { en: 'No accepted bids', ar: 'لا توجد عروض مقبولة' },
  },
  REJECTED: {
    icon: CircleX,
    tint: 'bg-rose-50 text-rose-800 dark:bg-rose-950 dark:text-rose-200',
    color: '#f43f5e',
    en: 'Rejected',
    ar: 'مرفوض',
    empty: { en: 'No rejected bids', ar: 'لا توجد عروض مرفوضة' },
  },
  WITHDRAWN: {
    icon: Undo2,
    tint: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-200',
    color: '#94a3b8',
    en: 'Withdrawn',
    ar: 'مسحوب',
    empty: { en: 'No withdrawn bids', ar: 'لا توجد عروض مسحوبة' },
  },
} as const;

export type BidTotals = {
  counts: NonNullable<ListMyBidsResponse['statusCounts']>;
  partial: boolean;
};

export function readBidStatus(value: string | null) {
  return BID_STATUSES.find((status) => status === value);
}

/** An older API only provides a lower bound from unfiltered pages.
 * Never present the rows for one status as totals for the other three. */
export function bidTotals(
  first: ListMyBidsResponse | undefined,
  items: readonly MyBidSummary[],
  hasMore: boolean,
  status?: BidStatus,
): BidTotals | undefined {
  if (first?.statusCounts) return { counts: first.statusCounts, partial: false };
  if (!first || status) return undefined;
  const counts = { PENDING: 0, ACCEPTED: 0, REJECTED: 0, WITHDRAWN: 0 };
  for (const bid of items) counts[bid.status]++;
  return { counts, partial: hasMore };
}
