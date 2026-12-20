import type { TechnicalIncidentDiagnostics } from '@homeservicemarketplace/contracts';
import { API_BASE_URL } from '../api';
import {
  currentOnboardingStep,
  technicalRoute,
  type TechnicalFailureEvent,
} from './technical-events';

// Element errors do not bubble. Report owned static assets and media only,
// never external tiles, blob previews, file names, signed URLs or DOM text.
// Chunk/import failures use the React boundary or the startup observer.
export function observeAssetFailures(
  queue: (failure: TechnicalFailureEvent, diagnostics: TechnicalIncidentDiagnostics) => void,
) {
  const failed = ({ target }: Event) => {
    const src =
      target instanceof HTMLImageElement
        ? target.currentSrc || target.src
        : target instanceof HTMLLinkElement && target.rel === 'stylesheet'
          ? target.href
          : undefined;
    if (!src) return;
    const url = URL.parse(src, window.location.origin);
    if (!url) return;
    const page = technicalRoute(window.location.pathname);
    if (!page) return;
    const localAsset = url.origin === window.location.origin && url.pathname.startsWith('/assets/');
    const apiMedia =
      url.origin === URL.parse(API_BASE_URL, window.location.origin)?.origin &&
      /^\/v1\/(?:media\/|.*\/(?:media|avatar)$)/u.test(url.pathname);
    const route = localAsset ? '/assets' : apiMedia ? technicalRoute(url.pathname) : null;
    if (!route) return;
    queue(
      {
        source: 'FRONTEND',
        code: 'CLIENT_RUNTIME_ERROR',
        operation: 'asset_load',
        route,
        onboardingStep: currentOnboardingStep(page),
      },
      { page, online: navigator.onLine },
    );
  };
  window.addEventListener('error', failed, true);
  return () => window.removeEventListener('error', failed, true);
}
