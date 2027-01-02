import { startupSeconds } from './startup-policy';

const seenKey = 'bamrak.splash.seen';

function firstLaunch() {
  try {
    return !sessionStorage.getItem(seenKey);
  } catch {
    return true;
  }
}

/**
 * Read the policy alongside the module import. Only app entry points get
 * the extra wait, never an article, a direct task link or an SPA transition.
 */
export function prepareSplash(native: boolean) {
  const root = document.getElementById('root');
  const splash = document.getElementById('startup-loading');
  const launcher = /^\/(?:select|home|provider|admin)?\/?$/u.test(location.pathname);
  if (!root || !splash || (!native && !launcher) || !firstLaunch()) return;

  const started = performance.now();
  const duration = startupSeconds();
  let timer: number | undefined;
  let cancelled = false;

  const release = () => {
    root.classList.remove('startup-pending');
    root.inert = false;
  };
  const reveal = () => {
    splash.remove();
    release();
    try {
      sessionStorage.setItem(seenKey, '1');
    } catch {
      // Storage is optional, including in private WebViews.
    }
  };

  return {
    // Let React replace the static shell and load data without exposing
    // controls or keyboard focus underneath the visible status message.
    hold() {
      root.before(splash);
      root.inert = true;
      root.classList.add('startup-pending');
    },
    ready() {
      void duration.then((seconds) => {
        if (cancelled) return;
        const paint = performance.getEntriesByName('first-contentful-paint')[0]?.startTime;
        const remaining = (paint ?? started) + seconds * 1000 - performance.now();
        if (remaining > 0) timer = window.setTimeout(reveal, remaining);
        else reveal();
      });
    },
    cancel() {
      cancelled = true;
      window.clearTimeout(timer);
      release();
    },
  };
}
