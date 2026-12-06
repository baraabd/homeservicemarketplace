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

/** Observe a decision while a request is pending, including from the workspace shell. */
export function useProviderWorkAreaChange(options: { enabled?: boolean } = {}) {
  const client = useQueryClient();
  const revision = useRef<number | null>(null);
  const query = useQuery<ProviderWorkAreaChangeView, AxiosError>({
    queryKey: providerWorkAreaKey,
    queryFn: ({ signal }) => getProviderWorkAreaChange(signal),
    enabled: options.enabled ?? true,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: (state) => {
      const status = state.state.error?.response?.status;
      const terminal = status !== undefined && status >= 400 && status < 500;
      return state.state.data?.pending && !terminal ? 15_000 : false;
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
