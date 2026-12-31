import type {
  ListNotificationsQuery,
  MarkAllNotificationsReadRequest,
  MarkAllNotificationsReadResponse,
  MarkNotificationReadResponse,
  NotificationListResponse,
  NotificationUnreadCountResponse,
} from '@homeservicemarketplace/contracts';

import { api } from '../api';
import { inboxExperience } from '../marketplace-inbox';
import { markShownNotificationsRead } from '../notification-pages';

const SEEKER_EXPERIENCE = inboxExperience('seeker');

// Thin typed wrappers around the /v1/me/notifications endpoints. All
// requests carry credentials (api.ts sets `withCredentials: true`);
// mutations pick up the X-CSRF-Token header from the request
// interceptor; the 401-refresh interceptor handles transparent
// access-token refresh.

export async function listNotifications(
  query: ListNotificationsQuery = {},
  signal?: AbortSignal,
): Promise<NotificationListResponse> {
  const { data } = await api.get<NotificationListResponse>('/v1/me/notifications', {
    signal,
    params: {
      experience: SEEKER_EXPERIENCE,
      ...(query.unread !== undefined ? { unread: query.unread } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
    },
  });
  return data;
}

export async function getUnreadNotificationsCount(): Promise<NotificationUnreadCountResponse> {
  const { data } = await api.get<NotificationUnreadCountResponse>(
    '/v1/me/notifications/unread-count',
    { params: { experience: SEEKER_EXPERIENCE } },
  );
  return data;
}

export async function markNotificationRead(
  notificationId: string,
): Promise<MarkNotificationReadResponse> {
  const { data } = await api.post<MarkNotificationReadResponse>(
    `/v1/me/notifications/${notificationId}/read`,
  );
  return data;
}

// R17-B — read-all names the unread notifications the seeker was shown; one
// that arrived after the list was read stays unread.
export async function markAllNotificationsRead(
  ids: string[],
): Promise<MarkAllNotificationsReadResponse> {
  return markShownNotificationsRead(ids, async (batch) => {
    const body: MarkAllNotificationsReadRequest = { ids: batch };
    const { data } = await api.post<MarkAllNotificationsReadResponse>(
      '/v1/me/notifications/read-all',
      body,
      { params: { experience: SEEKER_EXPERIENCE } },
    );
    return data;
  });
}

export async function deleteNotification(notificationId: string): Promise<void> {
  await api.delete(`/v1/me/notifications/${notificationId}`);
}
