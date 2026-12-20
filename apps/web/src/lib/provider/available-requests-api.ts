import type {
  ProviderAvailableRequestDetailResponse,
  ProviderAvailableRequestListResponse,
  ProviderAvailableRequestsQuery,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';

// Sprint 5.2 (canonical) — typed wrappers around
// /v1/provider/available-requests. Read-only — credentials carried
// by the shared axios instance, no CSRF token needed.

export async function listAvailableRequests(
  query: ProviderAvailableRequestsQuery = {},
  signal?: AbortSignal,
): Promise<ProviderAvailableRequestListResponse> {
  const params: Record<string, string | number> = {};
  if (query.category) params.category = query.category;
  if (query.near) params.near = query.near;
  if (query.limit !== undefined) params.limit = query.limit;
  if (query.cursor) params.cursor = query.cursor;
  if (query.ids) params.ids = query.ids;
  const { data } = await api.get<ProviderAvailableRequestListResponse>(
    '/v1/provider/available-requests',
    { params, signal },
  );
  // K05's cursor is a scan continuation: an empty/short page can still
  // continue, and the cursor need not be one of its visible request ids.
  if (
    !data ||
    !Array.isArray(data.items) ||
    data.items.some((item) => !item || typeof item.id !== 'string' || !item.id.trim()) ||
    (data.nextCursor !== null &&
      (typeof data.nextCursor !== 'string' ||
        !data.nextCursor.trim() ||
        data.nextCursor === query.cursor))
  ) {
    throw new Error('Invalid available requests response');
  }
  return data;
}

export async function getAvailableRequestDetail(
  requestId: string,
): Promise<ProviderAvailableRequestDetailResponse> {
  const { data } = await api.get<ProviderAvailableRequestDetailResponse>(
    `/v1/provider/available-requests/${encodeURIComponent(requestId)}`,
  );
  return data;
}
