import type {
  TrackingRole,
  TrackingSessionInput,
  TrackingUtm,
} from '@homeservicemarketplace/contracts';
import {
  attribute,
  campaign,
  context,
  linkSlug,
  referrerHost,
  trackingPage,
  trackingPlatform,
  type Attribution,
} from './attribution';
import { exposeSession, getChoice } from './consent';

const DEVICE = 'bm.device.v1';
const TAB = 'bm.session.v1';
const ATTRIBUTION_LIFETIME = 30 * 24 * 60 * 60_000;
const TAB_IDLE = 30 * 60_000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu;

interface Device {
  anonymous: string;
  install?: string;
  expires: number;
  touch?: Attribution;
}
interface Tab {
  session_id: string;
  session_token: string;
  lastSeen: number;
  anonymous: string;
}
let device: Device | undefined;
let tab: Tab | undefined;
let landing = true;
let announced: string | undefined;
let referral: string | undefined;

function save(key: typeof DEVICE | typeof TAB, value?: Device | Tab) {
  try {
    const storage = key === DEVICE ? localStorage : sessionStorage;
    if (value) storage.setItem(key, JSON.stringify(value));
    else storage.removeItem(key);
  } catch {
    /* In-memory sessions still work. */
  }
}

function storedTouch(value: TrackingUtm, marketing: boolean) {
  const params = new URLSearchParams();
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') params.set(key.endsWith('clid') ? key : 'utm_' + key, item);
  }
  return campaign(params, marketing);
}

function restoreDevice(now: number, marketing: boolean): Device {
  try {
    const value = JSON.parse(localStorage.getItem(DEVICE) ?? 'null') as Device | null;
    if (
      value &&
      uuid.test(value.anonymous) &&
      value.expires > now &&
      value.expires <= now + ATTRIBUTION_LIFETIME
    ) {
      const prior = value.touch;
      return {
        anonymous: value.anonymous,
        expires: value.expires,
        install: value.install && uuid.test(value.install) ? value.install : undefined,
        touch: prior && {
          first: storedTouch(prior.first, marketing),
          last: storedTouch(prior.last, marketing),
          slug: linkSlug(new URLSearchParams({ bm_link: prior.slug ?? '' })),
        },
      };
    }
  } catch {
    /* Invalid or blocked storage starts a clean journey. */
  }
  return { anonymous: crypto.randomUUID(), expires: now + ATTRIBUTION_LIFETIME };
}

function restoreTab(anonymous: string, now: number): Tab {
  try {
    const prior = JSON.parse(sessionStorage.getItem(TAB) ?? 'null') as Tab | null;
    if (
      prior?.anonymous === anonymous &&
      uuid.test(prior.session_id) &&
      uuid.test(prior.session_token) &&
      prior.lastSeen <= now &&
      now - prior.lastSeen < TAB_IDLE
    )
      return prior;
  } catch {
    /* No usable credentials. */
  }
  return {
    anonymous,
    session_id: crypto.randomUUID(),
    session_token: crypto.randomUUID(),
    lastSeen: now,
  };
}

export function forgetSession() {
  const previous = tab;
  device = undefined;
  tab = undefined;
  landing = true;
  referral = undefined;
  announced = undefined;
  exposeSession();
  save(DEVICE);
  save(TAB);
  return previous && { session_id: previous.session_id, session_token: previous.session_token };
}

export function touchTab() {
  if (!tab || !getChoice().analytics) return;
  tab.lastSeen = Date.now();
  save(TAB, tab);
}

export function startSession(path: string, role: TrackingRole): TrackingSessionInput | undefined {
  const consent = getChoice();
  if (!consent.analytics || !globalThis.crypto?.randomUUID) return;
  const now = Date.now();
  if (!device || device.expires <= now) device = restoreDevice(now, consent.marketing);
  if (!tab || tab.anonymous !== device.anonymous || now - tab.lastSeen >= TAB_IDLE)
    tab = restoreTab(device.anonymous, now);
  touchTab();
  exposeSession(tab.session_id + '.' + tab.session_token);
  const search = new URLSearchParams(location.search);
  if (landing) referral = referrerHost(document.referrer);
  const referrer = landing ? referral : undefined;
  landing = false;
  const tags = campaign(search, consent.marketing);
  if (referrer && !tags.source && !/(?:\p{N}[ .-]?){7}/u.test(referrer)) {
    tags.source = referrer.slice(0, 80);
    tags.medium ??= 'referral';
  }
  device.touch = attribute(device.touch, tags, linkSlug(search));
  if (trackingPlatform !== 'web') device.install ??= crypto.randomUUID();
  save(DEVICE, device);
  // A native MMP adapter may forward these consented correlation identifiers
  // with its signed server callback. An app launch alone never records an install.
  if (
    device.install &&
    trackingPlatform !== 'web' &&
    consent.marketing &&
    announced !== tab.session_id
  ) {
    announced = tab.session_id;
    window.dispatchEvent(
      new CustomEvent('bm:attribution-ready', {
        detail: {
          session_id: tab.session_id,
          install_id: device.install,
          platform: trackingPlatform,
        },
      }),
    );
  }
  return {
    session_id: tab.session_id,
    session_token: tab.session_token,
    anonymous_id: device.anonymous,
    ...(trackingPlatform !== 'web' && device.install ? { install_id: device.install } : {}),
    platform: trackingPlatform,
    role,
    consent_granted: true,
    marketing_consent: consent.marketing,
    recovery_consent: consent.recovery,
    context: context(path, device.touch, referral),
  };
}

export function currentSession(role: TrackingRole) {
  return startSession(trackingPage(location.pathname, location.hash).path, role);
}
