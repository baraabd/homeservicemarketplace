import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListAdminProvidersQuery } from '@homeservicemarketplace/contracts';

import {
  adminProviderListParams,
  approveAdminProvider,
  getAdminProvider,
  getAdminProviderAudit,
  listAdminProviders,
  reactivateAdminProvider,
  rejectAdminProvider,
  suspendAdminProvider,
  updateAdminProviderReviewNotes,
} from '../../../lib/admin/admin-providers-api';

const LIST_REFETCH_MS = 60_000;

export const adminProvidersQueryKeys = {
  root: ['admin', 'providers'] as const,
  list: (filters: ListAdminProvidersQuery) =>
    ['admin', 'providers', 'list', adminProviderListParams(filters)] as const,
  detail: (providerProfileId: string) =>
    ['admin', 'providers', 'detail', providerProfileId] as const,
  audit: (providerProfileId: string) => ['admin', 'providers', 'audit', providerProfileId] as const,
};

export function useAdminProviders(filters: ListAdminProvidersQuery = {}) {
  return useQuery({
    queryKey: adminProvidersQueryKeys.list(filters),
    queryFn: ({ queryKey, signal }) => listAdminProviders(queryKey[3], signal),
    refetchInterval: LIST_REFETCH_MS,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
}

export function useAdminProviderDetail(providerProfileId: string | null | undefined) {
  return useQuery({
    queryKey: adminProvidersQueryKeys.detail(providerProfileId ?? ''),
    queryFn: () => getAdminProvider(providerProfileId!),
    enabled: Boolean(providerProfileId),
    staleTime: 5_000,
  });
}

export function useAdminProviderAudit(providerProfileId: string | null | undefined) {
  return useQuery({
    queryKey: adminProvidersQueryKeys.audit(providerProfileId ?? ''),
    queryFn: () => getAdminProviderAudit(providerProfileId!),
    enabled: Boolean(providerProfileId),
    staleTime: 5_000,
  });
}

function invalidateProviders(qc: ReturnType<typeof useQueryClient>) {
  // The prefix already covers detail and audit. Invalidating those again
  // would cancel and restart their reads after each write.
  void qc.invalidateQueries({ queryKey: adminProvidersQueryKeys.root });
}

export function useUpdateAdminProviderReviewNotes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ providerProfileId, notes }: { providerProfileId: string; notes: string }) =>
      updateAdminProviderReviewNotes(providerProfileId, notes),
    onSuccess: () => invalidateProviders(qc),
  });
}

export function useAdminProviderDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: {
      providerProfileId: string;
      action: 'approve' | 'reject' | 'suspend' | 'reactivate';
      reason?: string | null;
    }) => {
      const id = vars.providerProfileId;
      switch (vars.action) {
        case 'approve':
          return approveAdminProvider(id, vars.reason ?? null);
        case 'reject':
          return rejectAdminProvider(id, vars.reason ?? null);
        case 'suspend':
          return suspendAdminProvider(id, vars.reason ?? null);
        case 'reactivate':
          return reactivateAdminProvider(id);
      }
    },
    onSuccess: () => invalidateProviders(qc),
  });
}
