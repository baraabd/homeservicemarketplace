import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AxiosError } from 'axios';
import type {
  GetProviderProfileResponse,
  ProviderWorkAreaChangeView,
} from '@homeservicemarketplace/contracts';
import {
  cancelProviderWorkAreaChange,
  createProviderWorkAreaChange,
  getProviderWorkAreaChange,
} from '../../../lib/provider/provider-work-area-api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';

export const providerWorkAreaKey = ['provider', 'work-area-change'] as const;

function isTerminalReadError(error: AxiosError | null) {
  const status = error?.response?.status;
  return status !== undefined && status >= 400 && status < 500;
}

/** Observe a decision while a request is pending, including from the workspace shell. */
export function useProviderWorkAreaChange(options: { enabled?: boolean } = {}) {
  const client = useQueryClient();
  const revision = useRef<number | null>(null);
  const query = useQuery<ProviderWorkAreaChangeView, AxiosError>({
    queryKey: providerWorkAreaKey,
    queryFn: ({ signal }) => getProviderWorkAreaChange(signal),
    // A missing route on an older API cannot recover by changing tabs. Keep
    // the failure visible until an explicit retry succeeds, including when a
    // second observer mounts on the settings route. Manual refetch still runs.
    enabled: (state) => (options.enabled ?? true) && !isTerminalReadError(state.state.error),
    staleTime: 15_000,
    refetchOnWindowFocus: (state) => !isTerminalReadError(state.state.error),
    refetchOnReconnect: (state) => !isTerminalReadError(state.state.error),
    refetchInterval: (state) => {
      return state.state.data?.pending && !isTerminalReadError(state.state.error) ? 15_000 : false;
    },
    retry: (count, error) => {
      const status = error.response?.status;
      return (status === undefined || status >= 500) && count < 1;
    },
    retryOnMount: false,
  });

  useEffect(() => {
    if (
      options.enabled === false ||
      !query.data ||
      query.isError ||
      revision.current === query.data.revision
    )
      return;
    const cachedProfile = client.getQueryData<GetProviderProfileResponse>(
      providerQueryKeys.profile.get(),
    );
    const profileRevision = cachedProfile?.profile?.serviceAreaRevision;
    const changed =
      revision.current !== null ||
      (typeof profileRevision === 'number' && profileRevision !== query.data.revision);
    revision.current = query.data.revision;
    if (!changed) return;
    void client.invalidateQueries({ queryKey: providerQueryKeys.profile.root });
    void client.invalidateQueries({ queryKey: providerQueryKeys.availableRequests.root });
    void client.invalidateQueries({ queryKey: providerQueryKeys.capabilities.get() });
    void client.invalidateQueries({ queryKey: providerQueryKeys.onboarding.root });
    void client.invalidateQueries({ queryKey: providerQueryKeys.wallet.root });
  }, [client, query.data, query.isError, options.enabled]);

  return query;
}

export function useCreateProviderWorkAreaChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: createProviderWorkAreaChange,
    onMutate: () => client.cancelQueries({ queryKey: providerWorkAreaKey }),
    onSuccess: async (view) => {
      await client.cancelQueries({ queryKey: providerWorkAreaKey });
      client.setQueryData(providerWorkAreaKey, view);
    },
    onError: () => void client.invalidateQueries({ queryKey: providerWorkAreaKey }),
  });
}

export function useCancelProviderWorkAreaChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: cancelProviderWorkAreaChange,
    onMutate: () => client.cancelQueries({ queryKey: providerWorkAreaKey }),
    onSuccess: async (view) => {
      await client.cancelQueries({ queryKey: providerWorkAreaKey });
      client.setQueryData(providerWorkAreaKey, view);
    },
    onError: () => void client.invalidateQueries({ queryKey: providerWorkAreaKey }),
  });
}
