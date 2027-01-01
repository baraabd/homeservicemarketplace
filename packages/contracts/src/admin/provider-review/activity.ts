import type { MoneyWire } from '../../money/wire';

/** A deliberately narrow read model. No private asset keys, receipts or contact fields. */
export type ProviderActivitySection =
  | 'bookings'
  | 'requests'
  | 'bids'
  | 'reviews'
  | 'conversations'
  | 'payments'
  | 'subscriptions';

interface ActivityRecord {
  requestCode?: string;
  bookingCode?: string;
  publicCode?: string;
  id: string;
  createdAt: string;
}
interface JobRecord {
  requestId: string;
  status: string;
  category: { labelAr: string; labelEn: string } | null;
}

export type ProviderActivityRecord = ActivityRecord &
  (
    | ({ kind: 'requests' } & JobRecord)
    | ({
        kind: 'bookings' | 'bids';
        amount: number;
        currency: string;
        amountScale: number | null;
      } & JobRecord)
    | { kind: 'reviews'; bookingId: string; status: string; rating: number; comment: string | null }
    | {
        kind: 'conversations';
        requestId: string | null;
        bookingId: string | null;
        messageCount: number;
      }
    | { kind: 'messages'; senderRole: 'SEEKER' | 'PROVIDER' | 'SYSTEM'; body: string }
    | { kind: 'payments'; status: string; planKey: string; total: MoneyWire }
    | { kind: 'subscriptions'; status: string; planKey: string; endsAt: string | null }
  );

export interface ProviderActivityPage {
  items: ProviderActivityRecord[];
  nextCursor: string | null;
}
