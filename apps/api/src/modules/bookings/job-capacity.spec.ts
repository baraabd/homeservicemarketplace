import { cashExecution } from './cash-execution';
import { assertDirectBooking, assignJobSlot, jobCapacity } from './job-capacity';

const basic = {
  maxConcurrentActiveJobs: 1,
  maxScheduledJobs: 0,
  allowScheduledQueueWhenBusy: false,
};
const professional = { ...basic, maxScheduledJobs: 1, allowScheduledQueueWhenBusy: true };
const workshop = { ...professional, maxConcurrentActiveJobs: 3 };

describe('annual job capacity', () => {
  it.each([basic, professional, workshop])(
    'prevents a public ASAP booking past the active limit',
    (plan) => {
      const full = jobCapacity({ active: plan.maxConcurrentActiveJobs, queued: 0 }, plan);
      expect(() => assignJobSlot(full, false, false)).toThrow('no available job slots');
      expect(
        assignJobSlot(
          jobCapacity({ active: plan.maxConcurrentActiveJobs - 1, queued: 0 }, plan),
          false,
          false,
        ),
      ).toBe('active');
    },
  );
  it('reserves newly available slots for waiting jobs without changing the displayed counts', () => {
    const waiting = { active: 1, queued: 1 };
    const plan = { ...professional, maxConcurrentActiveJobs: 2 };
    const capacity = jobCapacity(waiting, plan);
    expect(capacity).toMatchObject({ ...waiting, canStart: false, canQueue: true });
    expect(() => assignJobSlot(capacity, false, false)).toThrow('no available job slots');
    expect(assignJobSlot(capacity, true, false)).toBe('queued');
    expect(assignJobSlot(jobCapacity(waiting, workshop), false, false)).toBe('active');
    expect(jobCapacity({ ...waiting, queued: 2 }, plan).canQueue).toBe(false);
    expect(jobCapacity(waiting, { ...plan, allowScheduledQueueWhenBusy: false })).toMatchObject({
      canStart: false,
      canQueue: false,
    });
  });
  it('distinguishes scheduled work and direct requests from public ASAP requests', () => {
    const busy = { active: 1, queued: 0 };
    expect(() => assignJobSlot(jobCapacity(busy, basic), true, false)).toThrow();
    expect(assignJobSlot(jobCapacity(busy, professional), true, false)).toBe('queued');
    expect(assignJobSlot(jobCapacity(busy, professional), false, true)).toBe('queued');
    expect(() =>
      assignJobSlot(jobCapacity({ ...busy, queued: 1 }, professional), true, true),
    ).toThrow();
    expect(() =>
      assignJobSlot(
        jobCapacity(busy, { ...professional, allowScheduledQueueWhenBusy: false }),
        true,
        true,
      ),
    ).toThrow();
  });
  it('requires both plan permission and private target even with free capacity', () => {
    expect(() => assertDirectBooking('pro1', 'pro2', true)).toThrow();
    expect(() => assertDirectBooking('pro1', 'pro1', false)).toThrow();
    expect(() => assertDirectBooking('pro1', 'pro1', true)).not.toThrow();
    expect(() => assertDirectBooking(null, 'pro1', false)).not.toThrow();
  });
});

describe('cash execution projections', () => {
  const snapshot = { queued: false, markedFinishedAt: null, autoCloseAt: null, autoClosed: false };
  it('uses the existing booking state plus independent execution facts', () => {
    expect(cashExecution('SCHEDULED', null)).toEqual({});
    expect(cashExecution('SCHEDULED', { ...snapshot, queued: true }).execution?.state).toBe(
      'queued',
    );
    expect(cashExecution('SCHEDULED', snapshot).execution?.state).toBe('reserved');
    expect(cashExecution('CANCELLED', { ...snapshot, queued: true }).execution?.state).toBe(
      'cancelled',
    );
    expect(cashExecution('IN_PROGRESS', snapshot).execution?.state).toBe('in_progress');
    expect(
      cashExecution('IN_PROGRESS', { ...snapshot, markedFinishedAt: new Date() }).execution?.state,
    ).toBe('awaiting_customer_confirmation');
    expect(cashExecution('COMPLETED', snapshot).execution?.state).toBe('completed');
    expect(cashExecution('COMPLETED', { ...snapshot, autoClosed: true }).execution).toMatchObject({
      state: 'auto_closed',
      paymentMethod: 'CASH',
      commissionAmountSyp: 0,
    });
  });
});
