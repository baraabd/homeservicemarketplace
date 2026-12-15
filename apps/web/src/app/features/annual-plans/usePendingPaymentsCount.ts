import { useQuery } from '@tanstack/react-query';
import { annualKeys, getPendingPaymentCount } from './annual-plans.api';

/** The shell only needs the total. Keep provider details inside Finance. */
export function usePendingPaymentsCount(adminId: string | undefined, poll = true) {
  const count = useQuery({
    queryKey: annualKeys.pending(adminId ?? ''),
    queryFn: ({ signal }) => getPendingPaymentCount(signal),
    enabled: Boolean(adminId),
    staleTime: 5_000,
    refetchInterval: poll ? 30_000 : false,
    refetchOnWindowFocus: true,
    gcTime: 0,
    retry: false,
  });
  return adminId && count.isSuccess ? count.data : undefined;
}
