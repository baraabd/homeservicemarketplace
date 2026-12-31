// The selector and session restore must not load the server CommonJS barrel,
// including when Vite auto-discovers an older generated config.
import { notificationRoute } from '../../../../packages/contracts/src/notification-route';

// Browser workspaces and older binaries keep their scoped inboxes. A native
// app can switch workspaces without a new account or a second unread cursor.
export const unifiedInbox = import.meta.env.VITE_APP_SURFACE === 'unified';

export function inboxExperience(workspace: 'seeker' | 'provider') {
  return unifiedInbox ? 'marketplace' : workspace;
}

export function noticeLabel(path: string | null | undefined, lang: 'ar' | 'en') {
  if (!unifiedInbox) return '';
  if (path?.startsWith('/provider/')) return lang === 'ar' ? 'المهني · ' : 'Professional · ';
  if (path?.startsWith('/home/')) return lang === 'ar' ? 'العميل · ' : 'Customer · ';
  return '';
}

// Cross-workspace taps must resolve to a known in-app route. Never reuse
// admin, authentication, payment URLs or arbitrary server-provided queries.
export function inboxDestination(path: string | null | undefined): string | null {
  if (!unifiedInbox || !path) return null;
  if (/^\/provider\/my-plan\?subscriptionId=[A-Za-z0-9_-]{1,128}$/u.test(path))
    return '/provider/annual-plans';
  if (/^\/provider\/(?:my-plan|annual-plans|manual-payments\/[A-Za-z0-9_-]{1,100})$/u.test(path))
    return '/provider/annual-plans';
  if (
    /^\/(?:provider\/(?:jobs|status|profile(?:-corrections|\/work-area)?|verification|support|financial-history|onboarding(?:\/[A-Za-z0-9_-]{1,100})?)|home\/(?:directory|profile|bookings|messages|support)|disputes\/[A-Za-z0-9_-]{1,100})$/u.test(
      path,
    )
  )
    return path;
  return notificationRoute(path);
}
