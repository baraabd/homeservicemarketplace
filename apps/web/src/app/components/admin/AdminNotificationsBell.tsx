import { useState } from 'react';
import { Bell, X } from 'lucide-react';
import { Link } from 'react-router';
import { flattenNotificationPages } from '../../../lib/notification-pages';
import { NotificationPagination } from '../notifications/NotificationPagination';
import { notificationDestination } from '../notifications/notification-destination';

import {
  useAdminNotifications,
  useAdminUnreadNotificationsCount,
  useMarkAdminNotificationRead,
} from '../../hooks/admin/useAdminAuditLogs';

// Sprint 6.6 — admin top-bar notifications. The badge reads its
// unread count from /v1/admin/notifications?unread=true; the drawer
// lists recent items + a single-tap mark-read mutation.
//
// Replaces the prior `useEcosystem.adminNotifs` mock array — the
// data now flows through the real Notification table scoped by
// experience='admin' (deepLink starts with '/admin/').
export function AdminNotificationsBell({ lang }: { lang: string }) {
  const isAr = lang === 'ar';
  const [open, setOpen] = useState(false);
  // R17-B (B-9): the server's count, which a 50-row page cannot express.
  const unreadQuery = useAdminUnreadNotificationsCount();
  const allQuery = useAdminNotifications({});
  const markRead = useMarkAdminNotificationRead();

  const unreadCount = unreadQuery.data?.count ?? 0;
  // As on the provider bell (R17-B B-5): a count that could not be read is
  // not "nothing unread", and the button says so.
  const unknown = unreadQuery.data === undefined && unreadQuery.isError;
  const items = flattenNotificationPages(allQuery.data?.pages);

  const L = {
    title: isAr ? 'إشعارات الإدارة' : 'Admin notifications',
    close: isAr ? 'إغلاق' : 'Close',
    empty: isAr ? 'لا توجد إشعارات.' : 'No notifications yet.',
    loading: isAr ? 'جارٍ التحميل…' : 'Loading…',
    failed: isAr ? 'تعذّر تحميل الإشعارات.' : 'Could not load notifications.',
    markRead: isAr ? 'تم القراءة' : 'Mark read',
    open: isAr ? 'عرض التفاصيل' : 'View details',
    readFailed: isAr
      ? 'تعذّر تحديث حالة القراءة. أعد المحاولة.'
      : 'Could not update read status. Try again.',
    button: unknown
      ? isAr
        ? 'إشعارات الإدارة، تعذّر تحميل عدد غير المقروء'
        : 'Admin notifications, unread count couldn’t be loaded'
      : unreadCount > 0
        ? isAr
          ? `إشعارات الإدارة، ${unreadCount} غير مقروءة`
          : `Admin notifications, ${unreadCount} unread`
        : isAr
          ? 'إشعارات الإدارة'
          : 'Admin notifications',
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={L.button}
        data-count-state={unknown ? 'unknown' : 'known'}
        className="relative w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center active:scale-90 transition-all"
      >
        <Bell size={17} className="text-slate-600 dark:text-slate-300" />
        {unreadCount > 0 ? (
          <span
            className="absolute -top-1 -end-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white flex items-center justify-center border-2 border-white dark:border-slate-800"
            style={{ fontSize: '8px', fontWeight: 800 }}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label={L.title}
        >
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setOpen(false)}
            aria-label={L.close}
          />
          <div className="relative ms-auto w-full max-w-md bg-white dark:bg-slate-800 h-full overflow-y-auto p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h3
                className="text-slate-900 dark:text-white"
                style={{ fontSize: '18px', fontWeight: 800 }}
              >
                {L.title}
              </h3>
              <button
                onClick={() => setOpen(false)}
                aria-label={L.close}
                className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <X size={18} />
              </button>
            </div>

            {allQuery.isPending ? (
              <p className="text-slate-400" role="status" style={{ fontSize: '13px' }}>
                {L.loading}
              </p>
            ) : allQuery.isError && items.length === 0 ? (
              <p className="text-rose-600" role="status" style={{ fontSize: '13px' }}>
                {L.failed}
              </p>
            ) : items.length === 0 ? (
              <p className="text-slate-400" role="status" style={{ fontSize: '13px' }}>
                {L.empty}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {items.map((n) => (
                  <li
                    key={n.id}
                    className={`px-3 py-2 rounded-2xl flex items-start gap-2 ${
                      n.readAt
                        ? 'bg-slate-50 dark:bg-slate-700/40'
                        : 'bg-blue-50 dark:bg-blue-900/30'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <p
                        className="text-slate-900 dark:text-white"
                        style={{ fontSize: '13px', fontWeight: 600 }}
                      >
                        {n.title}
                      </p>
                      <p
                        className="text-slate-500 dark:text-slate-300"
                        style={{ fontSize: '12px' }}
                      >
                        {n.body}
                      </p>
                      <p className="text-slate-400 mt-0.5" style={{ fontSize: '10px' }}>
                        {new Date(n.createdAt).toLocaleString(isAr ? 'ar' : 'en')}
                      </p>
                      {notificationDestination(n, 'admin') ? (
                        <Link
                          to={notificationDestination(n, 'admin')!}
                          onClick={() => {
                            if (!n.readAt) markRead.mutate(n.id);
                            setOpen(false);
                          }}
                          className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 dark:text-blue-300 underline"
                        >
                          {L.open}
                        </Link>
                      ) : null}
                    </div>
                    {!n.readAt ? (
                      <button
                        type="button"
                        onClick={() => markRead.mutate(n.id)}
                        disabled={markRead.isPending}
                        className="px-2 py-1 rounded-2xl bg-blue-600 text-white disabled:opacity-50"
                        style={{ fontSize: '10px', fontWeight: 700 }}
                      >
                        {L.markRead}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {markRead.isError ? (
              <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
                {L.readFailed}
              </p>
            ) : null}
            <NotificationPagination
              lang={lang}
              count={items.length}
              hasMore={allQuery.hasNextPage}
              loading={allQuery.isFetching}
              failed={allQuery.isError || allQuery.paginationError}
              onLoadMore={() => {
                if (allQuery.isFetching) return;
                if (
                  allQuery.paginationError ||
                  (allQuery.isError && !allQuery.isFetchNextPageError)
                )
                  void allQuery.refetch();
                else void allQuery.fetchNextPage({ cancelRefetch: false });
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
