import type {
  TrackingContext,
  TrackingPageGroup,
  TrackingPlatform,
  TrackingUtm,
} from '@homeservicemarketplace/contracts';
import { runtimeEnvironment } from '../../runtime/environment';

// The public entry must stay isolated from the private contracts runtime.
// A stale development config can omit the allowlist. Fall back to /other.
declare const __HSM_PUBLIC_PATHS__: readonly string[];
const publicPaths = new Set(
  typeof __HSM_PUBLIC_PATHS__ === 'undefined' ? [] : __HSM_PUBLIC_PATHS__,
);

export const trackingPlatform: TrackingPlatform =
  runtimeEnvironment === 'mobile-ios'
    ? 'ios'
    : runtimeEnvironment === 'mobile-android'
      ? 'android'
      : 'web';
const PAGE_GROUPS: Record<string, TrackingPageGroup> = {
  '/': 'home',
  '/select': 'home',
  '/home': 'home',
  '/provider': 'home',
  '/explore': 'services',
  '/explore/directory': 'services',
  '/services': 'services',
  '/explore/pro': 'pricing',
  '/provider/annual-plans': 'pricing',
  '/provider/my-plan': 'pricing',
  '/signup': 'auth',
  '/login': 'auth',
  '/check-email': 'auth',
  '/verify-email': 'auth',
  '/forgot-password': 'auth',
  '/reset-password': 'auth',
  '/how': 'how_it_works',
  '/faq': 'faq',
  '/about': 'about',
  '/pricing': 'pricing',
};
const GROUP_TITLES: Record<TrackingPageGroup, string> = {
  city: 'City services',
  editorial: 'Guides and press',
  app_guide: 'App guide',
  home: 'Home',
  services: 'Services',
  service_detail: 'Service details',
  pricing: 'Plans',
  how_it_works: 'How it works',
  faq: 'FAQ',
  about: 'About',
  legal: 'Legal',
  auth: 'Account',
  other: 'BAmrak',
};
const TASKS =
  /^\/provider\/onboarding(?:\/(?:BASICS_IDENTITY|SERVICES_EXPERIENCE|WORK_AREA|WORKING_HOURS|PORTFOLIO|REVIEW_SUBMISSION))?$/u;
export function trackingPage(pathname: string, hash = '') {
  // Select known public segments. Private handles, object IDs, query strings
  // and page titles containing customer-supplied text never enter events.
  let path = pathname;
  let group: TrackingPageGroup;
  if ((path === '/' || path === '/select') && /^#(services|how|faq)$/u.test(hash))
    path = '/' + hash.slice(1);
  if (path === '/tools' || (publicPaths.has(path) && path.startsWith('/tools/')))
    return { path, page_group: 'other' as const, title: 'Home calculators' };
  if (Object.prototype.hasOwnProperty.call(PAGE_GROUPS, path)) group = PAGE_GROUPS[path];
  else if (publicPaths.has(path))
    group = path.startsWith('/cities')
      ? 'city'
      : path.startsWith('/apps/')
        ? 'app_guide'
        : 'editorial';
  else if (/^\/services\/[a-z][a-z-]{1,63}$/u.test(path)) group = 'service_detail';
  else if (/^\/legal\/(terms|contact|privacy|operator|subscriptions|delete-account)$/u.test(path))
    group = 'legal';
  else if (TASKS.test(path) || path === '/provider/verification') group = 'auth';
  else {
    path =
      /^\/(home|provider|explore)\/(bookings|profile|messages|support|status|requests|directory|bids)(?:\/|$)/u
        .exec(path)?.[0]
        .replace(/\/$/, '') ?? '/other';
    group = 'other';
  }
  return { path, page_group: group, title: GROUP_TITLES[group] };
}

const CAMPAIGN_KEYS = ['source', 'medium', 'campaign', 'content', 'term'] as const;
const CLICK_KEYS = ['gclid', 'fbclid', 'ttclid'] as const;
export function campaign(search: URLSearchParams, marketing: boolean) {
  const values: TrackingUtm = {};
  for (const key of CAMPAIGN_KEYS) {
    const value = search.get('utm_' + key)?.trim();
    if (value && /^[\p{L}\p{N} _.-]{1,80}$/u.test(value) && !/(?:\p{N}[ .-]?){7}/u.test(value))
      values[key] = value;
  }
  if (marketing) {
    for (const key of CLICK_KEYS) {
      const value = search.get(key);
      if (value && /^[A-Za-z0-9_-]{1,128}$/u.test(value)) values[key] = value;
    }
  }
  return values;
}

export function linkSlug(params: URLSearchParams) {
  const value = params.get('bm_link');
  return value && /^[a-z0-9][a-z0-9-]{1,62}$/u.test(value) ? value : undefined;
}

export interface Attribution {
  first: TrackingUtm;
  last: TrackingUtm;
  slug?: string;
}
export function attribute(
  previous: Attribution | undefined,
  incoming: TrackingUtm,
  slug?: string,
): Attribution {
  if (previous && !slug && !Object.keys(incoming).length) return previous;
  return { first: previous?.first ?? incoming, last: incoming, slug };
}

export function referrerHost(raw: string) {
  try {
    const url = new URL(raw);
    if (
      url.origin !== location.origin &&
      /^https?:$/u.test(url.protocol) &&
      /^[a-z0-9.-]{1,120}$/u.test(url.hostname)
    )
      return url.hostname;
  } catch {
    /* Direct navigation. */
  }
  return undefined;
}

export function context(path: string, touch: Attribution, referrer?: string): TrackingContext {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/u.test(ua);
  const android = ua.includes('Android');
  return {
    path,
    referrer,
    utm_first: touch.first,
    utm_last: touch.last,
    link_slug: touch.slug,
    locale: /^[a-z]{2}(?:-[A-Z]{2})?$/u.test(navigator.language) ? navigator.language : undefined,
    device_type: /iPad|Tablet/u.test(ua) ? 'tablet' : ios || android ? 'mobile' : 'desktop',
    os: ios
      ? 'ios'
      : android
        ? 'android'
        : ua.includes('Windows')
          ? 'windows'
          : ua.includes('Macintosh')
            ? 'macos'
            : ua.includes('Linux')
              ? 'linux'
              : 'other',
    browser: /Edg/u.test(ua)
      ? 'edge'
      : /Firefox|FxiOS/u.test(ua)
        ? 'firefox'
        : /Chrome|CriOS/u.test(ua)
          ? 'chrome'
          : ua.includes('Safari')
            ? 'safari'
            : 'other',
  };
}
