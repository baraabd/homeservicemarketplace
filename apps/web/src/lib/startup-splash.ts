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
  // Role dashboards are also destinations of sign-in, notifications and
  // cross-tab links. Never take focus away from those working screens.
  const launcher = ['/', '/select', '/select/'].includes(location.pathname);
  if (!root || !splash || (!native && !launcher) || !firstLaunch()) return;

  const started = performance.now();
  const duration = startupSeconds();
  // The static article uncovers itself after four seconds if scripts fail.
  // Respect longer configured launches without hiding an already visible article.
  const article = root.querySelector(':scope > article:first-child');
  if (article) {
    void duration.then((seconds) => {
      if (
        seconds > 4 &&
        root.contains(splash) &&
        getComputedStyle(splash).visibility !== 'hidden'
      ) {
        splash.style.animationDelay = seconds + 's';
      }
    });
  }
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
      if (article && getComputedStyle(splash).visibility === 'hidden') return;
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
