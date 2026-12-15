import { Prisma } from '@homeservicemarketplace/database';

// Shared by the map counters and the provider's active bookings, before pagination.
// A reservation holds a place even without a legacy execution row. Reporting
// completion frees it immediately, even while customer confirmation is pending.
export const slotExecutionJoin = Prisma.sql`
  LEFT JOIN "JobExecution" slot ON slot."bookingId" = booking.id`;
export const unfinishedBooking = Prisma.sql`
  booking.status IN ('SCHEDULED', 'IN_PROGRESS') AND slot."markedFinishedAt" IS NULL`;
export const activeSlot = Prisma.sql`slot.queued IS NOT TRUE`;
