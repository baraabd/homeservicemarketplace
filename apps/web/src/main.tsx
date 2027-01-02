import { prepareSplash } from './lib/startup-splash';
import { nativeRuntime } from './runtime/environment';
import { canonicalProductionDestination } from './lib/canonical-web-origin';

export async function start(onRenderFailure: () => void) {
  const destination = canonicalProductionDestination(
    window.location.href,
    import.meta.env.PROD ? import.meta.env.VITE_CANONICAL_WEB_ORIGIN : '',
  );
  if (destination) {
    window.location.replace(destination);
    return;
  }
  if (!nativeRuntime && import.meta.env.PROD && 'serviceWorker' in navigator) {
    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .catch(() => undefined);
  }
  const splash = prepareSplash(nativeRuntime);
  const { mountApp } = await import('./bootstrap');
  splash?.hold();
  mountApp(() => {
    splash?.cancel();
    onRenderFailure();
  }, splash?.ready);
}
