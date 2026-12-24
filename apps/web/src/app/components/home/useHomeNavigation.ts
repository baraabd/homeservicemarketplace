import { generatePath, useLocation, useMatch, useNavigate } from 'react-router';
import { CUSTOMER_ROUTES, TAB_PATHS } from './home-paths';
import type { JobDetailSource } from './JobDetailView';
import type { LeadCardProps } from './LeadCard';

// Opaque IDs are path segments. Reject malformed links before building an API request.
function validId(id: string | undefined) {
  return id === undefined || /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

export function useHomeNavigation() {
  const navigate = useNavigate();
  const location = useLocation();
  const allRequests = Boolean(useMatch(CUSTOMER_ROUTES.requests));
  const requestId = useMatch(CUSTOMER_ROUTES.request)?.params.requestId;
  const bookingId = useMatch(CUSTOMER_ROUTES.booking)?.params.bookingId;
  const bids = useMatch(CUSTOMER_ROUTES.bids)?.params;
  const invalid = ![requestId, bookingId, bids?.requestId, bids?.bidId].every(validId);
  const detail: JobDetailSource | null = requestId
    ? { kind: 'request', id: requestId }
    : bookingId
      ? { kind: 'booking', id: bookingId }
      : null;

  const open = (path: string) => {
    if (location.pathname === path) return;
    if (location.state?.fromCustomerScreen === path) navigate(-1);
    else navigate(path, { state: { fromCustomerScreen: location.pathname } });
  };
  // Only pop entries pushed by this shell. A cold link or a sign-in redirect
  // has no reliable previous customer screen and needs a local fallback.
  const back = () => {
    if (typeof location.state?.fromCustomerScreen === 'string') navigate(-1);
    else navigate(bookingId ? TAB_PATHS.bookings : TAB_PATHS.home, { replace: true });
  };
  const request = (id: string) => open(generatePath(CUSTOMER_ROUTES.request, { requestId: id }));
  const booking = (id: string) => open(generatePath(CUSTOMER_ROUTES.booking, { bookingId: id }));
  const offers = (id: string, bidId?: string) =>
    open(generatePath(CUSTOMER_ROUTES.bids, { requestId: id, bidId: bidId ?? null }));
  const lead = (item: LeadCardProps) => {
    if (item.activeBookingId) booking(item.activeBookingId);
    else if (item.status === 'pending') offers(item.id);
    else request(item.id);
  };

  return {
    allRequests,
    invalid,
    detail,
    bids,
    back,
    request,
    booking,
    offers,
    lead,
    list: () => open(CUSTOMER_ROUTES.requests),
  };
}
