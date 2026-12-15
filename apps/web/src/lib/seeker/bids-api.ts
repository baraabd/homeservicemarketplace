import type {
  AcceptBidResponse,
  BidListResponse,
  BidProviderResponse,
  BidSummary,
  ListBidsQuery,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';

// Thin typed wrappers around the /v1/me/requests/:requestId/bids
// endpoints. All requests carry credentials (api.ts sets
// `withCredentials: true`); mutations pick up the X-CSRF-Token
// header from the request interceptor; the 401-refresh interceptor
// handles transparent access-token refresh.

export async function listBidsForRequest(
  requestId: string,
  query: ListBidsQuery = {},
): Promise<BidListResponse> {
  const { data } = await api.get<BidListResponse>(`/v1/me/requests/${requestId}/bids`, {
    params: query.sort ? { sort: query.sort } : {},
  });
  return data;
}

export async function getBidDetail(requestId: string, bidId: string): Promise<BidSummary> {
  const { data } = await api.get<BidSummary>(`/v1/me/requests/${requestId}/bids/${bidId}`);
  return data;
}

export async function acceptBid(requestId: string, bidId: string): Promise<AcceptBidResponse> {
  const { data } = await api.post<AcceptBidResponse>(
    `/v1/me/requests/${requestId}/bids/${bidId}/accept`,
  );
  return data;
}

export async function getBidProvider(
  requestId: string,
  bidId: string,
  locale: 'ar' | 'en',
  cursor: string | null,
  signal: AbortSignal,
): Promise<BidProviderResponse> {
  const { data } = await api.get<BidProviderResponse>(
    `/v1/me/requests/${encodeURIComponent(requestId)}/bids/${encodeURIComponent(bidId)}/provider`,
    { params: { locale, cursor }, signal },
  );
  return data;
}
