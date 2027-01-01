import { createContext, useContext } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  ActivityJob,
  ActivityPerson,
  ActivityPage,
  ActivityRows,
  ActivitySummary,
} from '@homeservicemarketplace/contracts';
import { api } from '@/lib/api';
import { adminUsersQueryKeys } from '@/lib/admin/admin-users-api';
import type { ReviewLanguage } from '../../admin-provider-review/copy';
import type { ActivityKind } from '../navigation';

export interface DetailContextValue {
  lang: ReviewLanguage;
  summary: ActivitySummary;
  viewer: string;
}

export const DetailContext = createContext<DetailContextValue | null>(null);
export function useDetail() {
  const value = useContext(DetailContext);
  if (!value) throw new Error('Missing activity detail provider');
  return { ...value, ar: value.lang === 'ar' };
}

const base = '/v1/admin/activity';
export const accessPath = base + '/access';
export const privateOptions = {
  retry: false,
  gcTime: 0,
  staleTime: 0,
  refetchOnWindowFocus: false,
};

export function useRecord<K extends Exclude<ActivityKind, 'map'>>(kind: K, id: string) {
  const { viewer } = useDetail();
  return useQuery({
    ...privateOptions,
    queryKey: [...adminUsersQueryKeys.root, 'activity', viewer, 'record', kind, id],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<ActivityRows[K]>(
        base + '/' + kind + '/' + encodeURIComponent(id),
        { signal },
      );
      if (data.id !== id && data.publicCode !== id) throw new Error('Unexpected activity record');
      return data;
    },
  });
}

type Relation = 'bids' | 'chats' | 'cases';
export function useRelated<K extends Relation>(
  kind: K,
  request: ActivityJob,
  provider?: ActivityPerson,
) {
  const { viewer, summary } = useDetail();
  const requestId = request.id;
  const providerId = provider?.providerId;
  const enabled = (kind !== 'cases' || summary.canReadCases) && (!provider || !!providerId);
  const query = useInfiniteQuery({
    ...privateOptions,
    enabled,
    queryKey: [
      ...adminUsersQueryKeys.root,
      'activity',
      viewer,
      'related',
      kind,
      requestId,
      providerId,
    ],
    initialPageParam: { page: 1 } as { page: number; cursor?: string },
    queryFn: async ({ signal, pageParam }) => {
      const { data } = await api.get<ActivityPage<K>>(base + '/' + kind, {
        signal,
        params: { requestId, providerId, ...pageParam, limit: 50 },
      });
      return data;
    },
    getNextPageParam: ({ page, total, limit, nextCursor }) =>
      nextCursor
        ? { page: page + 1, cursor: nextCursor }
        : nextCursor === undefined && page * limit < total
          ? { page: page + 1 }
          : undefined,
  });
  const rows = new Map<string, ActivityRows[K]>();
  const visible = enabled && query.isSuccess && (!query.isFetching || query.isFetchingNextPage);
  if (visible)
    for (const page of query.data.pages)
      for (const item of page.items) {
        if (
          item.request.id === requestId &&
          item.request.client.id === request.client.id &&
          (!provider ||
            (item.provider.providerId === providerId && item.provider.id === provider.id))
        )
          rows.set(item.id, item);
      }
  return {
    items: [...rows.values()],
    total: visible ? query.data.pages[0]?.total : undefined,
    pending: enabled && !visible && !query.isError,
    failed: enabled && query.isError,
    retry: query.refetch,
    hasMore: enabled && query.hasNextPage,
    more: query.fetchNextPage,
    loadingMore: query.isFetchingNextPage,
  };
}
