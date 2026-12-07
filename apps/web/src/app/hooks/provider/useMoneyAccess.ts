import { useQuery } from '@tanstack/react-query';
import type { MoneyAccessResponse } from '@homeservicemarketplace/contracts';
import type { AxiosError } from 'axios';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';

export const moneyAccessKey = (userId: string) => ['money', 'access', userId] as const;

export function isTerminalMoneyRead(error: unknown) {
  const status = (error as AxiosError | null)?.response?.status;
  return status !== undefined && status >= 400 && status < 500;
}

/** Billing access is independent of work access and booking earnings. */
export function useMoneyAccess(enabled = true) {
  const { user } = useAuth();
  const query = useQuery<MoneyAccessResponse, AxiosError>({
    queryKey: moneyAccessKey(user?.id ?? ''),
    queryFn: async ({ signal }) =>
      (await api.get<MoneyAccessResponse>('/v1/money/access', { signal })).data,
    enabled: (state) => Boolean(user && enabled) && !isTerminalMoneyRead(state.state.error),
    staleTime: 0,
    retry: false,
    retryOnMount: false,
    refetchOnMount: (state) => !isTerminalMoneyRead(state.state.error),
    refetchOnWindowFocus: (state) => !isTerminalMoneyRead(state.state.error),
    refetchOnReconnect: (state) => !isTerminalMoneyRead(state.state.error),
    refetchInterval: (state) => (isTerminalMoneyRead(state.state.error) ? false : 30_000),
  });
  const verified = enabled && Boolean(user) && query.isSuccess && query.isFetchedAfterMount;
  return {
    ...query,
    canReadSelf: verified && query.data?.canReadSelf === true,
    canPurchaseSelf: verified && query.data?.canPurchaseSelf === true,
  };
}
