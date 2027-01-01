import type {
  ActivityAccessAuditPage,
  ActivitySection,
  ActivitySummary,
  ActivityPage,
  ActivityQuery,
  ActivityUser,
} from '@homeservicemarketplace/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';
import { adminUsersQueryKeys } from '../../../lib/admin/admin-users-api';

export type SummaryFilters = Pick<ActivityQuery, 'city' | 'service' | 'from' | 'to'>;

function readEndpoint(path: string, params: ActivityQuery | { cursor?: string }) {
  if (path === 'users') {
    const { q, ...filters } = params as ActivityQuery;
    return { url: '/v1/admin/users', params: { ...filters, view: 'activity', query: q } };
  }
  return { url: '/v1/admin/activity/' + path, params };
}

/** Rooted under users so a role or sign-in change also refreshes this directory. */
function useActivityRead<T>(
  path: string,
  params: ActivityQuery | { cursor?: string },
  poll = false,
) {
  const { user } = useAuth();
  const endpoint = readEndpoint(path, params);
  return useQuery({
    queryKey: [...adminUsersQueryKeys.root, 'activity', user?.id, path, params],
    queryFn: async ({ signal }) =>
      (await api.get<T>(endpoint.url, { params: endpoint.params, signal })).data,
    enabled: Boolean(user?.id),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: poll ? 60_000 : false,
  });
}

export function useActivitySummary(filters: SummaryFilters = {}) {
  return useActivityRead<ActivitySummary>('summary', filters, true);
}

export function useActivityPage<K extends ActivitySection>(section: K, filters: ActivityQuery) {
  return useActivityRead<ActivityPage<K extends 'requests' ? 'requests' | 'drafts' : K>>(
    section,
    { limit: 20, page: 1, ...filters },
    true,
  );
}
export function useActivityUser(userId: string) {
  return useActivityRead<ActivityUser>('users/' + encodeURIComponent(userId), {}, true);
}
export function useActivityAudit(cursor?: string) {
  return useActivityRead<ActivityAccessAuditPage>('access/audit', { cursor });
}
