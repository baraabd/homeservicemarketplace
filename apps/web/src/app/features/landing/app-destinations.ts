type Store = 'ios' | 'android';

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

// Never send both roles to a listing intended for only one of them.
function sharedListing(store: Store, shared: unknown, seeker: unknown, provider: unknown) {
  if (shared) return storeListing(store, shared);
  return seeker === provider ? storeListing(store, seeker) : null;
}

export function appListings() {
  return {
    android: sharedListing(
      'android',
      import.meta.env.VITE_APP_ANDROID_URL,
      import.meta.env.VITE_SEEKER_ANDROID_URL,
      import.meta.env.VITE_PROVIDER_ANDROID_URL,
    ),
    ios: sharedListing(
      'ios',
      import.meta.env.VITE_APP_IOS_URL,
      import.meta.env.VITE_SEEKER_IOS_URL,
      import.meta.env.VITE_PROVIDER_IOS_URL,
    ),
  };
}

// Only dedicated builds opt in. Never infer the installed app from viewport size.
export function appEntry(surface: unknown) {
  if (surface === 'seeker') return '/explore';
  if (surface === 'provider') return '/explore/pro';
  return null;
}
