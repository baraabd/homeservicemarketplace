import type {
  BookingStatus,
  ProviderCapabilitiesResponse,
} from '@homeservicemarketplace/contracts';
import { listAvailableRequests } from '../../../lib/provider/available-requests-api';
import { listProviderBookings } from '../../../lib/provider/provider-bookings-api';
import { getOnboardingHub } from '../../../lib/provider/provider-onboarding-hub-api';
import { listServiceRequests } from '../../../lib/seeker/requests-api';
import { nextActionTaskId } from '../provider-onboarding-v2/hub-view-state';

// Keep only the fields used on the selector. In particular, never put addresses,
// customer notes, photos, free text or identity documents in this query cache.
type Category = { labelAr: string | null; labelEn: string | null };
export type ActivityBooking = {
  id: string;
  status: BookingStatus;
  scheduledAt: string | null;
  category: Category | null;
};

const safeId = (id: string) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);

function category(value: Category | null) {
  return value
    ? {
        labelAr: typeof value.labelAr === 'string' ? value.labelAr : null,
        labelEn: typeof value.labelEn === 'string' ? value.labelEn : null,
      }
    : null;
}

// Prefer work underway, then the closest upcoming appointment. Never call
// a bounded first page the complete schedule or an expired date "upcoming".
function priorityBooking(rows: ActivityBooking[]) {
  const valid = rows.filter((row) => safeId(row.id));
  const ongoing = valid.find((row) => row.status === 'IN_PROGRESS');
  if (ongoing) return ongoing;
  const scheduled = valid.filter((row) => row.status === 'SCHEDULED');
  const now = Date.now();
  const upcoming = scheduled
    .filter((row) => Date.parse(row.scheduledAt ?? '') >= now)
    .sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!));
  return upcoming[0] ?? scheduled[0] ?? null;
}

export async function customerActivity(signal: AbortSignal) {
  const { items } = await listServiceRequests({ limit: 10 }, signal);
  const booking = priorityBooking(
    items.flatMap((row) =>
      row.activeBookingId && row.activeBookingStatus
        ? [
            {
              id: row.activeBookingId,
              status: row.activeBookingStatus,
              scheduledAt: row.scheduledAt,
              category: category(row.category),
            },
          ]
        : [],
    ),
  );
  if (booking) return { kind: 'booking' as const, booking };

  const open = items.filter(
    (row) =>
      row.status === 'OPEN_FOR_BIDS' &&
      safeId(row.id) &&
      Number.isSafeInteger(row.bidsCount) &&
      row.bidsCount >= 0,
  );
  const request = open.find((row) => row.bidsCount > 0) ?? open[0];
  return request
    ? {
        kind: 'request' as const,
        id: request.id,
        category: category(request.category),
        count: request.bidsCount,
      }
    : null;
}

export async function professionalBooking(signal: AbortSignal) {
  const { items } = await listProviderBookings({ scope: 'active', limit: 10 }, signal);
  return priorityBooking(
    items.map(({ id, status, scheduledAt, service }) => ({
      id,
      status,
      scheduledAt,
      category: category({ labelAr: service.categoryLabelAr, labelEn: service.categoryLabelEn }),
    })),
  );
}

export async function opportunity(signal: AbortSignal) {
  const { items } = await listAvailableRequests({ limit: 1 }, signal);
  // An empty page can still carry a scan cursor. Never infer a zero total.
  return items.length ? { category: category(items[0].category) } : null;
}

export async function applicationProgress() {
  const { tasks, progress, nextAction, status } = await getOnboardingHub();
  const target = nextActionTaskId(nextAction, tasks);
  const canOpen =
    (status === 'DRAFT' || status === 'ACTION_REQUIRED') &&
    target &&
    safeId(target) &&
    tasks.some((task) => task.id === target && task.status === 'AVAILABLE');
  return {
    complete: progress.complete,
    total: progress.total,
    to: canOpen ? '/provider/onboarding/' + target : '/provider/onboarding',
  };
}

export function professionalStep({ allowed, primaryReason }: ProviderCapabilitiesResponse) {
  if (allowed.includes('MANAGE_BOOKINGS') || allowed.includes('VIEW_MARKETPLACE')) return 'work';
  if (primaryReason === 'ONBOARDING_INCOMPLETE' && allowed.includes('COMPLETE_ONBOARDING'))
    return 'onboarding';
  if (primaryReason === 'VERIFICATION_REQUIRED' && allowed.includes('MANAGE_VERIFICATION'))
    return 'verify';
  if (primaryReason === 'AWAITING_REVIEW') return 'review';
  return 'status';
}
