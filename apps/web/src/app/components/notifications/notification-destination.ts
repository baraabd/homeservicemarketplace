import { inboxDestination, unifiedInbox } from '../../../lib/marketplace-inbox';
import { nativeRuntime } from '../../../runtime/environment';
import type { NotificationSummary } from '@homeservicemarketplace/contracts';
import { targetFromSummary } from '../../../lib/realtime/notification-target';
import { resolveAdminRoute } from '../admin/admin-routes';

const PROVIDER_ROUTE =
  /^\/provider(?:\/(?:jobs|status|activate|profile(?:-corrections|\/work-area)?|requests\/[A-Za-z0-9_-]{1,128}|wallet|verification|support|my-plan|annual-plans|financial-history|bids(?:\/[A-Za-z0-9_-]{1,100})?|bookings(?:\/[A-Za-z0-9_-]{1,100})?|messages(?:\/[A-Za-z0-9_-]{1,100})?|manual-payments\/[A-Za-z0-9_-]{1,100}|onboarding(?:\/[A-Za-z0-9_-]{1,100})?))?$/;

/** Navigation selects an existing route in this experience. It grants no
 * authority: the normal route and API guards still resolve current access. */
export function notificationDestination(
  row: NotificationSummary,
  experience: 'provider' | 'admin',
): string | null {
  if (unifiedInbox && experience === 'provider' && row.deepLink)
    return inboxDestination(row.deepLink);
  const target = experience === 'provider' ? targetFromSummary(row, 'provider') : null;
  const link = target?.deepLink ?? row.deepLink;
  if (!link?.startsWith('/') || link.startsWith('//') || link.includes('\\')) return null;
  const url = new URL(link, 'https://notifications.invalid');
  if (url.origin !== 'https://notifications.invalid') return null;
  if (!/^\/[A-Za-z0-9/_-]*$/.test(url.pathname)) return null;
  const known =
    experience === 'admin'
      ? url.pathname === '/admin/financial-operations' ||
        resolveAdminRoute(url.pathname).kind !== 'notFound'
      : PROVIDER_ROUTE.test(url.pathname) ||
        (target?.kind === 'dispute-detail' &&
          /^\/disputes\/[A-Za-z0-9_-]{1,100}$/.test(url.pathname));
  if (
    nativeRuntime &&
    known &&
    experience === 'provider' &&
    (url.pathname === '/provider/my-plan' ||
      url.pathname === '/provider/annual-plans' ||
      url.pathname.startsWith('/provider/manual-payments/'))
  )
    return '/provider/annual-plans';
  return known ? `${url.pathname}${url.search}${url.hash}` : null;
}
