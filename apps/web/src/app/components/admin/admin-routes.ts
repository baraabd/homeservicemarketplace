import { matchPath } from 'react-router';

export const ADMIN_SECTIONS = [
  'dashboard',
  'users',
  'catalog',
  'team',
  'providers',
  'reviews',
  'identity-cases',
  'financials',
  'disputes',
  'support',
  'technical-errors',
  'tracking',
  'programs',
  'realtime',
  'settings',
  'audit',
] as const;
export type AdminSection = (typeof ADMIN_SECTIONS)[number];

/** One explicit route inventory. Unknown descendants never render a different page. */
export function resolveAdminRoute(pathname: string) {
  const path = pathname.replace(/\/$/, '') || '/';
  if (path === '/admin/verification') return { kind: 'legacy' } as const;
  if (path === '/admin/work-area-changes')
    return { kind: 'workAreaChanges', section: 'reviews' } as const;
  if (path === '/admin/settings/verification-policies') {
    return { kind: 'policies', section: 'settings' } as const;
  }
  if (path === '/admin/settings/technical-team') {
    return { kind: 'technicalAccounts', section: 'settings' } as const;
  }
  const target = matchPath('/admin/marketplace/:resource/:id', path)?.params;
  if (
    target?.id &&
    /^[A-Za-z0-9_-]{1,128}$/.test(target.id) &&
    (target.resource === 'requests' || target.resource === 'bids' || target.resource === 'bookings')
  ) {
    return {
      kind: 'marketplace',
      section: 'dashboard',
      resource: target.resource,
      id: target.id,
    } as const;
  }
  const incident = matchPath('/admin/technical-errors/:incidentId', path);
  if (incident?.params.incidentId) {
    return {
      kind: 'technicalIncident',
      section: 'technical-errors',
      incidentId: incident.params.incidentId,
    } as const;
  }
  if (path === '/admin/manual-payments') {
    return { kind: 'manualPayments', section: 'financials' } as const;
  }
  const payment = matchPath('/admin/manual-payments/:paymentIntentId', path);
  if (payment?.params.paymentIntentId) {
    return {
      kind: 'manualPayment',
      section: 'financials',
      paymentIntentId: payment.params.paymentIntentId,
    } as const;
  }
  const dispute = matchPath('/admin/disputes/:caseId', path);
  if (dispute?.params.caseId)
    return { kind: 'dispute', section: 'disputes', caseId: dispute.params.caseId } as const;
  const provider = matchPath('/admin/providers/:providerProfileId', path);
  if (provider?.params.providerProfileId) {
    return {
      kind: 'provider',
      section: 'providers',
      providerProfileId: provider.params.providerProfileId,
    } as const;
  }
  const section = path === '/admin' ? 'dashboard' : path.slice('/admin/'.length);
  if (
    (path === '/admin' || path.startsWith('/admin/')) &&
    ADMIN_SECTIONS.includes(section as AdminSection)
  ) {
    return { kind: 'section', section: section as AdminSection } as const;
  }
  return { kind: 'notFound' } as const;
}

export type AdminRoute = ReturnType<typeof resolveAdminRoute>;

export function sectionPath(section: AdminSection) {
  return section === 'dashboard' ? '/admin' : `/admin/${section}`;
}

/** Only the Admin home and known lists can be a dossier's return destination. */
export function directoryReturn(search: string) {
  const target = new URLSearchParams(search).get('returnTo');
  return target &&
    (target === '/admin' ||
      target === '/admin/financials' ||
      /^\/admin\/(providers|reviews|users|identity-cases|work-area-changes|programs)(\?[^#]*)?$/.test(
        target,
      ))
    ? target
    : '/admin/reviews';
}

/** Deep links keep their own URLs, but always highlight the owning navigation item. */
export function navigationSection(route: AdminRoute) {
  if (route.kind === 'legacy') return 'providers';
  if (!('section' in route)) return undefined;
  switch (route.section) {
    case 'reviews':
    case 'identity-cases':
      return 'providers';
    case 'disputes':
      return 'support';
    default:
      return route.section;
  }
}
