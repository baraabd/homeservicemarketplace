import type { PrismaTx } from '@homeservicemarketplace/database';
import type { BookingWithProviderRelations } from '../../infrastructure/persistence/bookings/booking.repository';
import { AppError } from '../../shared/errors/app-error';
import { lockAnnualProvider, resolveAnnualPlan } from '../annual-plans/annual-plan-resolver';
import type { NotificationsService } from '../notifications/notifications.service';
import { promoteQueuedJobs } from './job-capacity';

/** Start and finish are protected by the same per-provider lock as acceptance.
 * A reservation survives downgrade. Queued work must first be promoted. */
export async function beginCashJob(
  tx: PrismaTx,
  booking: BookingWithProviderRelations,
  promotedSeekers: Set<string>,
) {
  await lockAnnualProvider(tx, booking.providerId);
  const plan = await resolveAnnualPlan(tx, booking.providerId);
  // A workshop can lose capacity while it has several jobs reserved. Keep
  // all its accepted obligations, but serialize new starts at the lower cap.
  const running = await tx.booking.count({
    where: {
      providerId: booking.providerId,
      deletedAt: null,
      status: 'IN_PROGRESS',
      OR: [{ execution: null }, { execution: { markedFinishedAt: null } }],
    },
  });
  if (running >= plan.maxConcurrentActiveJobs) {
    throw new AppError('CONFLICT', 'Finish an active job before starting another.', 409, {
      reason: 'ACTIVE_JOB_CAPACITY_EXCEEDED',
    });
  }
  if (booking.execution?.queued) {
    await promoteQueuedJobs(tx, booking.providerId, plan, promotedSeekers);
  }
  const changed = await tx.jobExecution.updateMany({
    where: { bookingId: booking.id, queued: false, startedAt: null, markedFinishedAt: null },
    data: { startedAt: new Date() },
  });
  if (!changed.count)
    throw new AppError('CONFLICT', 'This job is queued or already started.', 409, {
      reason: 'JOB_NOT_READY',
    });
}

/** Receipt of cash is asserted only by the provider. Keep the public booking
 * IN_PROGRESS until confirmation or timeout. This avoids prematurely enabling
 * reviews, crediting completed work or counting revenue in existing reports. */
export async function markCashReceived(
  tx: PrismaTx,
  booking: BookingWithProviderRelations,
  actorUserId: string,
  notifications: NotificationsService,
  promotedSeekers: Set<string>,
) {
  const { id: bookingId, providerId } = booking;
  await lockAnnualProvider(tx, providerId);
  const plan = await resolveAnnualPlan(tx, providerId);
  const now = new Date();
  const autoCloseAt = new Date(now.getTime() + plan.autoCloseHours * 3_600_000);
  const changed = await tx.jobExecution.updateMany({
    where: {
      bookingId,
      queued: false,
      startedAt: { not: null },
      markedFinishedAt: null,
      completedAt: null,
      booking: { providerId, status: 'IN_PROGRESS', deletedAt: null },
    },
    data: { markedFinishedAt: now, autoCloseAt },
  });
  if (changed.count !== 1)
    throw new AppError('CONFLICT', 'This job cannot be marked finished.', 409);
  await tx.bookingEvent.create({
    data: {
      bookingId,
      actorUserId,
      type: 'BOOKING_STATUS_CHANGED',
      metadata: {
        execution: 'awaiting_customer_confirmation',
        autoCloseAt: autoCloseAt.toISOString(),
        paymentMethod: 'CASH',
        commissionAmountSyp: 0,
      },
    },
  });
  await promoteQueuedJobs(tx, providerId, plan, promotedSeekers);
  await notifications.createForUser(
    {
      userId: booking.seekerUserId,
      actorUserId,
      type: 'BOOKING_CASH_CONFIRMATION',
      title: 'Confirm your booking',
      body: 'The provider marked the work finished and reported receiving cash.',
      resourceType: 'BOOKING',
      resourceId: bookingId,
      deepLink: `/home/bookings/${bookingId}`,
      metadata: { bookingId, requestId: booking.requestId },
    },
    tx,
  );
}

export type CashClosure = { mode: 'customer'; userId: string } | { mode: 'timeout' };

/** The booking lock is also taken by dispute intake and review creation.
 * Always re-read eligibility after acquiring it, even for worker candidates. */
export async function lockCashClosure(
  tx: PrismaTx,
  bookingId: string,
  closure: CashClosure,
  now: Date,
) {
  const customerId = closure.mode === 'customer' ? closure.userId : null;
  if (closure.mode === 'customer' && !customerId)
    throw new AppError('NOT_FOUND', 'Booking not found.', 404);
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Booking" WHERE id = ${bookingId} AND "deletedAt" IS NULL
      AND (${customerId}::text IS NULL OR "seekerUserId" = ${customerId})
    FOR UPDATE
  `;
  if (!locked.length) {
    if (closure.mode === 'customer') throw new AppError('NOT_FOUND', 'Booking not found.', 404);
    return false;
  }
  const updated = await tx.jobExecution.updateMany({
    where: {
      bookingId,
      markedFinishedAt: { not: null },
      completedAt: null,
      ...(closure.mode === 'timeout' ? { autoCloseAt: { lte: now } } : {}),
      booking: {
        status: 'IN_PROGRESS',
        deletedAt: null,
        disputes: {
          none: { status: { in: ['OPEN', 'IN_REVIEW'] }, deletedAt: null },
        },
      },
    },
    data: { completedAt: now, autoClosed: closure.mode === 'timeout' },
  });
  if (!updated.count && closure.mode === 'customer') {
    throw new AppError('CONFLICT', 'The booking is not awaiting confirmation or is disputed.', 409);
  }
  return updated.count === 1;
}
