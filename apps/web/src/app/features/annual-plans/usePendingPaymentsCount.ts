import { useQuery } from '@tanstack/react-query';
import { useRealtimeInterval } from '../../../lib/realtime/use-realtime-interval';
import { annualKeys, getPendingPaymentCount } from './annual-plans.api';

/** A bounded safety read covers lost broadcasts even on a connected socket. */
export function usePaymentReviewInterval(live: boolean) {
  return useRealtimeInterval(live ? 60_000 : false, { readyMs: 300_000 });
}

/** The shell only needs the total. Keep provider details inside Finance. */
export function usePendingPaymentsCount(adminId: string | undefined, poll = true) {
  const interval = usePaymentReviewInterval(Boolean(adminId) && poll);
  const count = useQuery({
    queryKey: annualKeys.pending(adminId ?? ''),
    queryFn: ({ signal }) => getPendingPaymentCount(signal),
    enabled: Boolean(adminId),
    staleTime: 60_000,
    // The finance tab observes the shell's count without a second timer or mount refresh.
    refetchOnMount: poll,
    ...interval,
    gcTime: 0,
    retry: false,
  });
  return adminId && count.isSuccess ? count.data : undefined;
}
