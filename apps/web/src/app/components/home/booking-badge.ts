import type { BookingStatus, CashExecution } from '@homeservicemarketplace/contracts';
import { bookingStatusLabel, BOOKING_COPY } from '../provider/bookings/booking-copy';

const styles = {
  SCHEDULED: 'bg-amber-50 border-amber-200 text-amber-800',
  IN_PROGRESS: 'bg-blue-50 border-blue-200 text-blue-700',
  COMPLETED: 'bg-green-50 border-green-200 text-green-700',
  CANCELLED: 'bg-red-50 border-red-200 text-red-700',
} satisfies Record<BookingStatus, string>;

export function customerBookingBadge(
  lang: 'ar' | 'en',
  status: BookingStatus,
  execution?: CashExecution,
) {
  const waiting = execution?.state === 'awaiting_customer_confirmation';
  return {
    label: waiting
      ? lang === 'ar'
        ? 'بانتظار تأكيدك'
        : 'Awaiting your confirmation'
      : bookingStatusLabel(BOOKING_COPY[lang], status, execution),
    style: waiting ? styles.SCHEDULED : styles[status],
  };
}
