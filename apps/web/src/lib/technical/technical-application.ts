import type { TechnicalApplication } from '@homeservicemarketplace/contracts';
import { getIntendedApp, type IntendedApp } from '../intended-app';

const APPLICATIONS = {
  SEEKER: true,
  PROVIDER: true,
  ADMIN: true,
  TECHNICAL: true,
  UNKNOWN: true,
} as const satisfies Record<TechnicalApplication, true>;

export function technicalApplication(value: unknown): TechnicalApplication | undefined {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(APPLICATIONS, value)
    ? (value as TechnicalApplication)
    : undefined;
}

export function isAuthenticationPage(pathname: string): boolean {
  return /^\/(?:login|signup|verify-email|check-email|forgot-password|reset-password)\/?$/u.test(
    pathname,
  );
}

// Only the current branded auth screen may override a launcher choice.
// The return URL and any router state stay outside incident metadata.
let renderedAuthApp: IntendedApp | undefined;
export function bindAuthApplication(app: IntendedApp) {
  renderedAuthApp = app;
  return () => {
    renderedAuthApp = undefined;
  };
}

/** Fixed UI context, independent of roles and never used to authorize a request. */
export function currentTechnicalApplication(
  pathname = window.location.pathname,
): TechnicalApplication {
  if (/^\/admin(?:\/|$)/u.test(pathname)) return 'ADMIN';
  if (/^\/technical(?:\/|$)/u.test(pathname)) return 'TECHNICAL';
  if (/^\/provider(?:\/|$)/u.test(pathname)) return 'PROVIDER';
  // Only authentication screens follow the explicit app chosen in this tab.
  // A stale intent cannot label the shared selector or disputes workspace.
  if (isAuthenticationPage(pathname))
    return technicalApplication((renderedAuthApp ?? getIntendedApp())?.toUpperCase()) ?? 'UNKNOWN';
  if (
    /^\/(?:home|requests|leads|jobs|bids|bookings|profile|notifications|support)(?:\/|$)/u.test(
      pathname,
    )
  )
    return 'SEEKER';
  return 'UNKNOWN';
}
