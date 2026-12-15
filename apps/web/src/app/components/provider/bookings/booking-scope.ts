import { useSearchParams } from 'react-router';
import type { ListProviderBookingsQuery } from '@homeservicemarketplace/contracts';

type Scope = ListProviderBookingsQuery['scope'];

export function useBookingScope(): Scope {
  const [params] = useSearchParams();
  return params.get('scope') === 'active' ? 'active' : undefined;
}

export function bookingPath(scope?: Scope, bookingId?: string) {
  const detail = bookingId ? `/${encodeURIComponent(bookingId)}` : '';
  return `/provider/bookings${detail}${scope ? `?scope=${scope}` : ''}`;
}
