import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRealtimeInterval } from '../../../lib/realtime/use-realtime-interval';
import type {
  MarkAllNotificationsReadResponse,
  MarkNotificationReadResponse,
  NotificationUnreadCountResponse,
} from '@homeservicemarketplace/contracts';

import {
  deleteNotification,
  getUnreadNotificationsCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../../lib/seeker/notifications-api';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';
import { useNotificationPages } from '../useNotificationPages';

export function useNotifications(filter?: { unread?: boolean }) {
  return useNotificationPages(
    seekerQueryKeys.notifications.list(filter),
    (cursor, signal) => listNotifications({ ...filter, cursor }, signal),
    20_000,
  );
}

// The badge recovers independently when the drawer is closed.
export function useUnreadNotificationsCount() {
  return useQuery<NotificationUnreadCountResponse>({
    queryKey: seekerQueryKeys.notifications.unreadCount(),
    queryFn: () => getUnreadNotificationsCount(),
    staleTime: 5 * 1000,
    ...useRealtimeInterval(15_000),
  });
}

// Mark-one-read mutation. Idempotent server-side. On success,
// invalidate the notifications root so list + unread count both
// refetch (the badge clears, the drawer row flips to read).
export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation<MarkNotificationReadResponse, Error, string>({
    mutationFn: (notificationId: string) => markNotificationRead(notificationId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: seekerQueryKeys.notifications.root });
    },
  });
}

// Mark-all-read mutation. Idempotent (returns count: 0 when nothing
// was unread). Same invalidation as single mark-read.
export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useMutation<MarkAllNotificationsReadResponse, Error, string[]>({
    mutationFn: (ids: string[]) => markAllNotificationsRead(ids),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: seekerQueryKeys.notifications.root });
    },
  });
}

// Soft-delete (HTTP 204). The drawer doesn't expose this surface yet
// but the hook is here so a future "clear notifications" CTA can
// hook in cleanly.
export function useDeleteNotification() {
  const qc = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: (notificationId: string) => deleteNotification(notificationId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: seekerQueryKeys.notifications.root });
    },
  });
}
