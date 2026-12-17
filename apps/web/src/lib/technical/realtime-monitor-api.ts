import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import type { RealtimeMonitorSnapshot, RealtimePolicy } from '@homeservicemarketplace/contracts';
import { applyRealtimePolicy } from '../realtime/policy';
import { api } from '../api';
import { technicalKeys } from './technical-api';

const endpoint = '/v1/technical/realtime';
export const monitorRefreshSeconds = 15;

export function statusOf(error: unknown) {
  return isAxiosError(error) ? error.response?.status : undefined;
}

function denied(error: unknown) {
  const status = statusOf(error);
  return status === 401 || status === 403;
}

export function useRealtimeMonitor(userId: string) {
  const client = useQueryClient();
  const queryKey = [...technicalKeys.all, 'realtime', userId] as const;
  const update = useMutation({
    mutationFn: async (body: { policy: RealtimePolicy; reason: string }) =>
      (await api.put<RealtimePolicy>(endpoint + '/policy', body)).data,
    gcTime: 0,
    retry: false,
    onSuccess: async (policy) => {
      // A slow metrics response must never undo a confirmed update.
      await client.cancelQueries({ queryKey });
      client.setQueryData<RealtimeMonitorSnapshot>(queryKey, (current) =>
        current && current.policy.version < policy.version ? { ...current, policy } : current,
      );
      void client.invalidateQueries({ queryKey });
    },
    onError: (error) => {
      if (statusOf(error) === 409) void client.invalidateQueries({ queryKey });
    },
  });
  const snapshot = useQuery({
    enabled: !denied(update.error),
    queryKey,
    queryFn: async ({ signal }) =>
      (await api.get<RealtimeMonitorSnapshot>(endpoint, { signal })).data,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => (denied(state.error) ? false : monitorRefreshSeconds * 1000),
    refetchIntervalInBackground: false,
  });
  const accessDenied = denied(snapshot.error) || denied(update.error);
  const policy = snapshot.data?.policy;
  // A technical-only tab has no marketplace socket. Apply confirmed policy
  // changes from this account's response, never an editor draft.
  useEffect(() => {
    if (!accessDenied && policy) applyRealtimePolicy(policy);
  }, [accessDenied, policy]);
  return { snapshot, update, accessDenied };
}
