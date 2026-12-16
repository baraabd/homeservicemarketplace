import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRealtimeInterval } from '../../../lib/realtime/use-realtime-interval';

import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { useNotificationPages } from '../useNotificationPages';
import {
  getProviderUnreadNotificationsCount,
  listProviderNotifications,
  markAllProviderNotificationsRead,
  markProviderNotificationRead,
} from '../../../lib/provider/provider-notifications-api';

const LIST_REFETCH_MS = 20_000;
const COUNT_REFETCH_MS = 15_000;

export function useProviderNotifications(filters: { unread?: boolean } = {}) {
  return useNotificationPages(
    providerQueryKeys.notifications.list({ unread: filters.unread }),
    (cursor, signal) => listProviderNotifications({ ...filters, cursor }, signal),
    LIST_REFETCH_MS,
  );
}

export function useProviderUnreadNotificationsCount() {
  return useQuery({
    queryKey: providerQueryKeys.notifications.unreadCount(),
    queryFn: getProviderUnreadNotificationsCount,
    ...useRealtimeInterval(COUNT_REFETCH_MS),
    staleTime: 5_000,
  });
}

export function useMarkProviderNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => markProviderNotificationRead(notificationId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: providerQueryKeys.notifications.root });
    },
  });
}

export function useMarkAllProviderNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => markAllProviderNotificationsRead(ids),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: providerQueryKeys.notifications.root });
    },
  });
}
