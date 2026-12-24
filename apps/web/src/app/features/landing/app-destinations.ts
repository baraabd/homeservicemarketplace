import type { GuestApp } from '../explore/auth-link';

type Store = 'ios' | 'android';

const urls: Record<GuestApp, Record<Store, unknown>> = {
  seeker: {
    ios: import.meta.env.VITE_SEEKER_IOS_URL,
    android: import.meta.env.VITE_SEEKER_ANDROID_URL,
  },
  provider: {
    ios: import.meta.env.VITE_PROVIDER_IOS_URL,
    android: import.meta.env.VITE_PROVIDER_ANDROID_URL,
  },
};

export function storeListing(store: Store, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (store === 'ios') {
    return url.hostname === 'apps.apple.com' &&
      /^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id\d+\/?$/u.test(url.pathname)
      ? url.href
      : null;
  }
  return url.hostname === 'play.google.com' &&
    url.pathname === '/store/apps/details' &&
    /^[a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)+$/u.test(url.searchParams.get('id') ?? '')
    ? url.href
    : null;
}

export function storeLinks(app: GuestApp) {
  return (['ios', 'android'] as const).flatMap((store) => {
    const url = storeListing(store, urls[app][store]);
    return url ? [{ url, label: store === 'ios' ? 'App Store' : 'Google Play' }] : [];
  });
}

// Only dedicated builds opt in. Never infer the installed app from viewport size.
export function appEntry(surface: unknown) {
  if (surface === 'seeker') return '/explore';
  if (surface === 'provider') return '/explore/pro';
  return null;
}
