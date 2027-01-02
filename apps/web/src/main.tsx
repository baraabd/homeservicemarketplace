import { prepareSplash } from './lib/startup-splash';
import { nativeRuntime } from './runtime/environment';
import { canonicalProductionDestination } from './lib/canonical-web-origin';
import { currentTechnicalApplication } from './lib/technical/technical-application';
import { sendStartupSignal } from './lib/technical/technical-startup';

const canonicalDestination = canonicalProductionDestination(
  window.location.href,
  import.meta.env.PROD ? import.meta.env.VITE_CANONICAL_WEB_ORIGIN : '',
);

if (canonicalDestination) {
  // Redirect before the application module graph or authentication requests load.
  window.location.replace(canonicalDestination);
} else {
  if (!nativeRuntime && import.meta.env.PROD && 'serviceWorker' in navigator) {
    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .catch(() => undefined);
  }
  const splash = prepareSplash(nativeRuntime);
  // A rejected application import keeps the existing HTML recovery screen.
  void import('./bootstrap')
    .then(({ mountApp }) => {
      splash?.hold();
      mountApp(splash?.ready);
    })
    .catch((error: unknown) => {
      splash?.cancel();
      void sendStartupSignal('WEB_BOOT', currentTechnicalApplication());
      console.error('[startup] Application could not start', error);
      document.getElementById('startup-loading')?.setAttribute('hidden', '');
      document.getElementById('startup-error')?.removeAttribute('hidden');
      document.getElementById('startup-retry')?.addEventListener('click', () => {
        window.location.reload();
      });
    });
}
