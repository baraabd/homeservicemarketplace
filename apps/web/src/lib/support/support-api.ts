import { useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query';
import type {
  AdminSupportSummaryResponse,
  AdminSupportTicketDetailView,
  CloseSupportTicketRequest,
  CreateSupportTicketRequest,
  CreateSupportTicketResponse,
  ListAdminSupportTicketsResponse,
  ListSupportTicketsResponse,
  RateSupportTicketRequest,
  SendSupportMessageRequest,
  SendSupportMessageResponse,
  SupportAgentAvailabilityView,
  SupportTicketActionRequest,
  SupportTicketDetailView,
  SupportTicketStatus,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';
import { isRealtimeSocketReady } from '../realtime/socket-client';
import { supportQueryKeys } from './query-keys';

export { supportQueryKeys } from './query-keys';

const root = (admin: boolean) => (admin ? '/v1/admin/support/tickets' : '/v1/me/support/tickets');
const detail = (admin: boolean, id: string) => `${root(admin)}/${encodeURIComponent(id)}`;

export function supportResponseStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

function retrySupport(failures: number, error: unknown): boolean {
  const status = supportResponseStatus(error);
  return !(status && status >= 400 && status < 500) && failures < 1;
}

/** Push is the normal accelerator. These mounted, visible queries provide a
 * bounded recovery path when it is disabled, disconnected or misses a hint. */
function supportInterval(query: {
  state: { error: unknown; fetchFailureCount: number };
}): number | false {
  const status = supportResponseStatus(query.state.error);
  if (status === 401 || status === 403 || status === 404) return false;
  return Math.min(
    (isRealtimeSocketReady() ? 30_000 : 5_000) * 2 ** Math.min(query.state.fetchFailureCount, 2),
    60_000,
  );
}

export function useSupportTickets<Admin extends boolean>({
  admin,
  status,
  enabled = true,
}: {
  admin: Admin;
  status?: Admin extends true ? SupportTicketStatus : never;
  enabled?: boolean;
}) {
  type Response = Admin extends true ? ListAdminSupportTicketsResponse : ListSupportTicketsResponse;
  return useInfiniteQuery({
    queryKey: supportQueryKeys.list(admin, status),
    initialPageParam: null as string | null,
    queryFn: async ({ signal, pageParam }) =>
      (
        await api.get<Response>(root(admin), {
          signal,
          params: {
            limit: 25,
            ...(pageParam ? { cursor: pageParam } : {}),
            ...(status ? { status } : {}),
          },
        })
      ).data,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: supportInterval,
    retry: retrySupport,
  });
}

export function useSupportTicket<Admin extends boolean>(ticketId: string | null, admin: Admin) {
  type Response = Admin extends true ? AdminSupportTicketDetailView : SupportTicketDetailView;
  return useQuery({
    queryKey: supportQueryKeys.detail(admin, ticketId),
    queryFn: async ({ signal }) =>
      (await api.get<Response>(detail(admin, ticketId!), { signal })).data,
    enabled: Boolean(ticketId),
    staleTime: 1_000,
    refetchOnWindowFocus: true,
    refetchInterval: supportInterval,
    retry: retrySupport,
  });
}

export function useSupportStats({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: supportQueryKeys.stats,
    queryFn: async ({ signal }) =>
      (await api.get<AdminSupportSummaryResponse>('/v1/admin/support/tickets/summary', { signal }))
        .data,
    enabled,
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: supportInterval,
    retry: retrySupport,
  });
}

export async function invalidateSupportQueries(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: supportQueryKeys.mine }),
    client.invalidateQueries({ queryKey: supportQueryKeys.admin }),
  ]);
}

export async function createSupportTicket(input: CreateSupportTicketRequest) {
  return (await api.post<CreateSupportTicketResponse>(root(false), input)).data;
}

export async function sendSupportMessage(
  ticketId: string,
  input: SendSupportMessageRequest,
  admin: boolean,
) {
  return (await api.post<SendSupportMessageResponse>(`${detail(admin, ticketId)}/messages`, input))
    .data;
}

export type SupportTicketAction = 'claim' | 'release' | 'pending' | 'resume' | 'close' | 'reopen';

export async function supportTicketAction(
  ticketId: string,
  action: SupportTicketAction,
  input: SupportTicketActionRequest | CloseSupportTicketRequest = {},
) {
  return (
    await api.post<AdminSupportTicketDetailView>(`${detail(true, ticketId)}/${action}`, input)
  ).data;
}

export async function rateSupportTicket(ticketId: string, input: RateSupportTicketRequest) {
  return (await api.post<SupportTicketDetailView>(`${detail(false, ticketId)}/rating`, input)).data;
}

/** Repeated true is the explicit available operator's heartbeat, not an
 * implicit sign-in side effect. The page owning that preference schedules it. */
export async function setSupportAvailability(available: boolean) {
  return (
    await api.post<SupportAgentAvailabilityView>('/v1/admin/support/tickets/availability', {
      available,
    })
  ).data;
}
