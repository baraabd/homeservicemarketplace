import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRealtimeInterval } from '../../../lib/realtime/use-realtime-interval';
import type {
  ListServiceRequestsQuery,
  ServiceRequestDetail,
  ServiceRequestTimelineResponse,
  UpdateServiceRequestRequest,
} from '@homeservicemarketplace/contracts';

import {
  cancelServiceRequest,
  getServiceRequest,
  getServiceRequestTimeline,
  listServiceRequests,
  reopenServiceRequest,
  updateServiceRequest,
} from '../../../lib/seeker/requests-api';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';
import { useOwnedListPages } from './useOwnedListPages';

// Preserve the public hook export without coupling create-only callers to
// the request-history pagination implementation.
export { useCreateServiceRequest } from './useCreateServiceRequest';

// ─── Queries ─────────────────────────────────────────────────────────────────

export function useRequests(query: ListServiceRequestsQuery = {}) {
  return useOwnedListPages(
    [
      ...seekerQueryKeys.requests.list(query.status ? { status: query.status } : undefined),
      'pages',
      { limit: query.limit ?? 50, cursor: query.cursor ?? null },
    ],
    (cursor, signal) => listServiceRequests({ ...query, cursor }, signal),
    query.cursor,
  );
}

export function useRequestDetail(requestId: string | null | undefined) {
  return useQuery<ServiceRequestDetail>({
    ...useRealtimeInterval(20_000),
    queryKey: requestId
      ? seekerQueryKeys.requests.detail(requestId)
      : ['seeker', 'requests', 'detail', '__noop__'],
    queryFn: () => getServiceRequest(requestId as string),
    enabled: typeof requestId === 'string' && requestId.length > 0,
    staleTime: 30 * 1000,
  });
}

export function useRequestTimeline(requestId: string | null | undefined) {
  return useQuery<ServiceRequestTimelineResponse>({
    ...useRealtimeInterval(20_000),
    queryKey: requestId
      ? seekerQueryKeys.requests.timeline(requestId)
      : ['seeker', 'requests', 'timeline', '__noop__'],
    queryFn: () => getServiceRequestTimeline(requestId as string),
    enabled: typeof requestId === 'string' && requestId.length > 0,
    staleTime: 15 * 1000,
  });
}

// ─── Mutations ───────────────────────────────────────────────────────────────
// All four mutations invalidate the requests root key on success so list
// + detail + timeline pick up the new state. Detail-targeted mutations
// also seed the new row into the detail cache (saves one round-trip).

function useRequestsInvalidator() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: seekerQueryKeys.requests.root });
}

export function useUpdateServiceRequest() {
  const qc = useQueryClient();
  const invalidate = useRequestsInvalidator();
  return useMutation<
    ServiceRequestDetail,
    Error,
    { requestId: string; input: UpdateServiceRequestRequest }
  >({
    mutationFn: ({ requestId, input }) => updateServiceRequest(requestId, input),
    onSuccess: (detail) => {
      qc.setQueryData(seekerQueryKeys.requests.detail(detail.id), detail);
      return invalidate();
    },
  });
}

export function useCancelServiceRequest() {
  const qc = useQueryClient();
  const invalidate = useRequestsInvalidator();
  return useMutation<ServiceRequestDetail, Error, string>({
    mutationFn: cancelServiceRequest,
    onSuccess: (detail) => {
      void qc.invalidateQueries({ queryKey: seekerQueryKeys.conversations.root });
      qc.setQueryData(seekerQueryKeys.requests.detail(detail.id), detail);
      return invalidate();
    },
  });
}

export function useReopenServiceRequest() {
  const qc = useQueryClient();
  const invalidate = useRequestsInvalidator();
  return useMutation<ServiceRequestDetail, Error, string>({
    mutationFn: reopenServiceRequest,
    onSuccess: (detail) => {
      void qc.invalidateQueries({ queryKey: seekerQueryKeys.conversations.root });
      qc.setQueryData(seekerQueryKeys.requests.detail(detail.id), detail);
      return invalidate();
    },
  });
}
