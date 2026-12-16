import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import type {
  TechnicalAccountCreateRequest,
  TechnicalAccountSummary,
  TechnicalAccountUpdateRequest,
  TechnicalIncidentDetail,
  TechnicalIncidentListQuery,
  TechnicalIncidentListResponse,
  TechnicalIncidentStats,
  TechnicalIncidentUpdateRequest,
  TechnicalTeamMember,
} from '@homeservicemarketplace/contracts';
import { api } from '../api';
import { adminUsersQueryKeys } from '../admin/admin-users-api';

const ROOT = '/v1/technical';
export const technicalKeys = {
  all: ['technical'] as const,
  stats: ['technical', 'stats'] as const,
  list: (query: TechnicalIncidentListQuery) => ['technical', 'incidents', query] as const,
  detail: (id: string) => ['technical', 'incident', id] as const,
  assignees: ['technical', 'assignees'] as const,
  accounts: ['technical', 'accounts'] as const,
};

export function useTechnicalStats({
  enabled = true,
  badge = false,
}: { enabled?: boolean; badge?: boolean } = {}) {
  return useQuery({
    queryKey: technicalKeys.stats,
    queryFn: async ({ signal }) =>
      (await api.get<TechnicalIncidentStats>(`${ROOT}/incidents/stats`, { signal })).data,
    enabled,
    staleTime: 10_000,
    refetchInterval: badge ? 60_000 : 15_000,
    refetchIntervalInBackground: false,
  });
}

export function useTechnicalIncidents(query: TechnicalIncidentListQuery) {
  return useQuery({
    queryKey: technicalKeys.list(query),
    queryFn: async ({ signal }) =>
      (
        await api.get<TechnicalIncidentListResponse>(`${ROOT}/incidents`, {
          params: query,
          signal,
        })
      ).data,
    staleTime: 5_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

export function useTechnicalIncident(id: string) {
  return useQuery({
    queryKey: technicalKeys.detail(id),
    queryFn: async ({ signal }) =>
      (
        await api.get<TechnicalIncidentDetail>(`${ROOT}/incidents/${encodeURIComponent(id)}`, {
          signal,
        })
      ).data,
    staleTime: 5_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

export function useTechnicalAssignees() {
  return useQuery({
    queryKey: technicalKeys.assignees,
    queryFn: async ({ signal }) =>
      (await api.get<{ items: TechnicalTeamMember[] }>(`${ROOT}/incidents/assignees`, { signal }))
        .data.items,
    staleTime: 30_000,
  });
}

export function useUpdateTechnicalIncident(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: TechnicalIncidentUpdateRequest) =>
      (
        await api.patch<TechnicalIncidentDetail>(
          `${ROOT}/incidents/${encodeURIComponent(id)}`,
          body,
        )
      ).data,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: technicalKeys.all });
    },
    onError: async (failure) => {
      if (isAxiosError(failure)) {
        if (failure.response?.status === 403)
          await client.invalidateQueries({ queryKey: technicalKeys.all });
        else if (failure.response?.status === 409)
          await client.invalidateQueries({ queryKey: technicalKeys.detail(id) });
      }
    },
  });
}

export function useTechnicalAccounts(enabled: boolean) {
  return useQuery({
    queryKey: technicalKeys.accounts,
    queryFn: async ({ signal }) =>
      (await api.get<{ items: TechnicalAccountSummary[] }>(`${ROOT}/accounts`, { signal })).data
        .items,
    enabled,
    staleTime: 10_000,
  });
}

async function refreshTechnicalAccounts(client: QueryClient) {
  await Promise.all([
    client.invalidateQueries({ queryKey: technicalKeys.all }),
    client.invalidateQueries({ queryKey: adminUsersQueryKeys.root }),
    client.invalidateQueries({ queryKey: adminUsersQueryKeys.roles() }),
  ]);
}

export function useCreateTechnicalAccount() {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async (body: TechnicalAccountCreateRequest) =>
      (await api.post<TechnicalAccountSummary>(`${ROOT}/accounts`, body)).data,
    onSuccess: () => refreshTechnicalAccounts(client),
  });
}

export function useUpdateTechnicalAccount() {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async ({ id, body }: { id: string; body: TechnicalAccountUpdateRequest }) =>
      (await api.patch<TechnicalAccountSummary>(`${ROOT}/accounts/${encodeURIComponent(id)}`, body))
        .data,
    onSuccess: () => refreshTechnicalAccounts(client),
  });
}
