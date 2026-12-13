import type { CashExecution } from '@homeservicemarketplace/contracts';
import type { BookingStatus, JobExecution } from '@homeservicemarketplace/database';

type Snapshot = Pick<JobExecution, 'queued' | 'markedFinishedAt' | 'autoCloseAt' | 'autoClosed'>;

function stateOf(status: BookingStatus, snapshot: Snapshot): CashExecution['state'] {
  switch (status) {
    case 'SCHEDULED':
      return snapshot.queued ? 'queued' : 'reserved';
    case 'IN_PROGRESS':
      return snapshot.markedFinishedAt ? 'awaiting_customer_confirmation' : 'in_progress';
    case 'COMPLETED':
      return snapshot.autoClosed ? 'auto_closed' : 'completed';
    case 'CANCELLED':
      return 'cancelled';
  }
}

export function cashExecution(
  status: BookingStatus,
  snapshot?: Snapshot | null,
): { execution?: CashExecution } {
  if (!snapshot) return {};
  return {
    execution: {
      state: stateOf(status, snapshot),
      autoCloseAt: snapshot.autoCloseAt?.toISOString() ?? null,
      commissionAmountSyp: 0,
      paymentMethod: 'CASH',
    },
  };
}
