import type { MouseEvent } from 'react';
import { getChoice } from '../../../lib/tracking/consent';
import { currentSession } from '../../../lib/tracking/session';
import type { GuestApp } from '../explore/auth-link';
import { nativeRuntime } from '../../../runtime/environment';
import mobileApps from '../../../../mobile-apps.json';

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

// Resolve at the user's click so a consent change cannot leave a personalized
// URL in the DOM. Only Play's documented install-referrer field carries the
// public session ID. Never pass the write capability or a contact.
export function storeDestination(raw: string, app: GuestApp) {
  const choice = getChoice();
  if (!choice.analytics || !choice.marketing || !storeListing('android', raw)) return raw;
  const session = currentSession(app === 'provider' ? 'provider' : 'customer');
  if (!session) return raw;
  const url = new URL(raw);
  const data = new URLSearchParams({ session_id: session.session_id });
  const { utm_last, link_slug } = session.context;
  if (link_slug) data.set('bm_link', link_slug);
  for (const [key, value] of Object.entries(utm_last)) {
    data.set(key.endsWith('clid') ? key : 'utm_' + key, value);
  }
  url.searchParams.set('referrer', data.toString());
  return url.href;
}

export function storeLinks(app: GuestApp) {
  if (nativeRuntime) return [];
  // Both entry points install the same package. Only attribution varies.
  const urls = {
    ios: import.meta.env.VITE_BAMRAK_IOS_URL,
    android: import.meta.env.VITE_BAMRAK_ANDROID_URL,
  };
  return (['ios', 'android'] as const).flatMap((store) => {
    const url = storeListing(store, urls[store]);
    if (!url) return [];
    if (store === 'android') {
      const ids = new URL(url).searchParams.getAll('id');
      if (ids.length !== 1 || ids[0] !== mobileApps[0].id) return [];
    }
    const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
      const anchor = event.currentTarget;
      const clean = anchor.href;
      anchor.href = storeDestination(clean, app);
      setTimeout(() => {
        anchor.href = clean;
      }, 0);
    };
    return [{ store, url, onClick, label: store === 'ios' ? 'App Store' : 'Google Play' }];
  });
}
