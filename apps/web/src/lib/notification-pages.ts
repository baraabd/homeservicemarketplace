import type { InfiniteData } from '@tanstack/react-query';
import type {
  MarkAllNotificationsReadResponse,
  NotificationListResponse,
  NotificationSummary,
} from '@homeservicemarketplace/contracts';
import { authRequestScope } from './auth-session-boundary';

export function validateNotificationPage(value: unknown): NotificationListResponse {
  if (
    !value ||
    typeof value !== 'object' ||
    !('items' in value) ||
    !Array.isArray(value.items) ||
    !value.items.every(
      (row) => row && typeof row === 'object' && typeof row.id === 'string' && row.id.length > 0,
    ) ||
    !('nextCursor' in value) ||
    (value.nextCursor !== null &&
      (typeof value.nextCursor !== 'string' ||
        value.nextCursor.length === 0 ||
        value.nextCursor !== value.items.at(-1)?.id))
  ) {
    throw new Error('The notification page could not be confirmed.');
  }
  return value as NotificationListResponse;
}

export function flattenNotificationPages(
  pages: readonly NotificationListResponse[] | undefined,
): NotificationSummary[] {
  const seen = new Set<string>();
  return (pages ?? []).flatMap((page) =>
    page.items.filter((row) => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    }),
  );
}

/** Arrival detection observes the newest page only. Loading history is never
 * an arrival, even when the older rows have the same timestamp as the head. */
export function newestNotificationPage(
  data: NotificationListResponse | InfiniteData<NotificationListResponse> | undefined,
): NotificationListResponse | undefined {
  return data && 'pages' in data ? data.pages[0] : data;
}

/** The server accepts at most 100 explicitly shown ids per request. Snapshot
 * the selected ids once: notifications arriving during these writes stay unread. */
export async function markShownNotificationsRead(
  ids: readonly string[],
  send: (batch: string[]) => Promise<MarkAllNotificationsReadResponse>,
): Promise<MarkAllNotificationsReadResponse> {
  const scope = authRequestScope();
  const selected = [...new Set(ids)];
  let updatedCount = 0;
  for (let start = 0; start < selected.length; start += 100) {
    if (authRequestScope() !== scope) throw new Error('Notification session changed.');
    const result = await send(selected.slice(start, start + 100));
    updatedCount += result.updatedCount;
  }
  return { updatedCount };
}
