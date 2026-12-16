import type {
  AdminProviderMutationResponse,
  AdminProviderSummary,
  ListAdminProvidersQuery,
  ListAdminProvidersResponse,
  ListProviderAuditEventsQuery,
  ListProviderAuditEventsResponse,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';

// Admin provider verification API client (Sprint 6.2 refined).
// Targets the canonical /v1/admin/providers/* surface.

// Share the exact request parameters with the cache key. Empty controls
// don't produce extra reads, while assignments and cursors stay distinct.
export function adminProviderListParams(query: ListAdminProvidersQuery): ListAdminProvidersQuery {
  const params: ListAdminProvidersQuery = {};
  if (query.status) params.status = query.status;
  if (query.query) params.query = query.query;
  if (query.userId) params.userId = query.userId;
  if (query.sort) params.sort = query.sort;
  if (query.assignment) params.assignment = query.assignment;
  if (query.identityState) params.identityState = query.identityState;
  if (query.portfolioState) params.portfolioState = query.portfolioState;
  if (query.country) params.country = query.country;
  if (query.submittedFrom) params.submittedFrom = query.submittedFrom;
  if (query.submittedTo) params.submittedTo = query.submittedTo;
  if (query.limit !== undefined) params.limit = query.limit;
  if (query.cursor) params.cursor = query.cursor;
  return params;
}

export async function listAdminProviders(
  params: ListAdminProvidersQuery = {},
  signal?: AbortSignal,
): Promise<ListAdminProvidersResponse> {
  const { data } = await api.get<ListAdminProvidersResponse>('/v1/admin/providers', {
    params,
    signal,
  });
  return data;
}

export async function getAdminProvider(providerProfileId: string): Promise<AdminProviderSummary> {
  const { data } = await api.get<AdminProviderSummary>(`/v1/admin/providers/${providerProfileId}`);
  return data;
}

export async function getAdminProviderAudit(
  providerProfileId: string,
  query: ListProviderAuditEventsQuery = {},
): Promise<ListProviderAuditEventsResponse> {
  const params: Record<string, string | number> = {};
  if (query.limit !== undefined) params.limit = query.limit;
  if (query.cursor) params.cursor = query.cursor;
  const { data } = await api.get<ListProviderAuditEventsResponse>(
    `/v1/admin/providers/${providerProfileId}/audit`,
    { params },
  );
  return data;
}

export async function updateAdminProviderReviewNotes(
  providerProfileId: string,
  notes: string,
): Promise<AdminProviderMutationResponse> {
  const { data } = await api.patch<AdminProviderMutationResponse>(
    `/v1/admin/providers/${providerProfileId}/review-notes`,
    { notes },
  );
  return data;
}

export async function approveAdminProvider(
  providerProfileId: string,
  note?: string | null,
): Promise<AdminProviderMutationResponse> {
  const { data } = await api.post<AdminProviderMutationResponse>(
    `/v1/admin/providers/${providerProfileId}/approve`,
    note ? { note } : {},
  );
  return data;
}

export async function rejectAdminProvider(
  providerProfileId: string,
  reason?: string | null,
): Promise<AdminProviderMutationResponse> {
  const { data } = await api.post<AdminProviderMutationResponse>(
    `/v1/admin/providers/${providerProfileId}/reject`,
    reason ? { reason } : {},
  );
  return data;
}

export async function suspendAdminProvider(
  providerProfileId: string,
  reason?: string | null,
): Promise<AdminProviderMutationResponse> {
  const { data } = await api.post<AdminProviderMutationResponse>(
    `/v1/admin/providers/${providerProfileId}/suspend`,
    reason ? { reason } : {},
  );
  return data;
}

export async function reactivateAdminProvider(
  providerProfileId: string,
): Promise<AdminProviderMutationResponse> {
  const { data } = await api.post<AdminProviderMutationResponse>(
    `/v1/admin/providers/${providerProfileId}/reactivate`,
    {},
  );
  return data;
}
