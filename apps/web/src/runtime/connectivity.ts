import { onlineManager } from '@tanstack/react-query';
import { nativeRuntime } from './environment';

const listeners = new Set<() => void>();
let offline = typeof navigator !== 'undefined' && navigator.onLine === false;
let version = 0;
export const isOffline = () => offline;

function update(connected: boolean) {
  version++;
  const changed = offline !== !connected;
  offline = !connected;
  // Native network transitions need not emit a WebView online/offline event.
  onlineManager.setOnline(connected);
  if (!changed) return;
  for (const listener of listeners) listener();
}

const online = () => update(true);
const disconnected = () => update(false);

export async function checkConnection() {
  const atStart = version;
  if (nativeRuntime) {
    try {
      const { Network } = await import('@capacitor/network');
      const status = await Network.getStatus();
      if (version === atStart) update(status.connected);
      return;
    } catch {
      /* Older shells still deliver WebView connectivity events. */
    }
  }
  if (version === atStart) update(navigator.onLine !== false);
}

export function observeConnectivity(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function startConnectivity() {
  onlineManager.setOnline(!offline);
  let stopped = false;
  let detach: (() => void) | undefined;
  window.addEventListener('online', online);
  window.addEventListener('offline', disconnected);
  if (nativeRuntime) {
    void import('@capacitor/network')
      .then(async ({ Network }) => {
        const subscription = await Network.addListener('networkStatusChange', (status) => {
          if (!stopped) update(status.connected);
        });
        detach = () => void subscription.remove().catch(() => undefined);
        if (stopped) detach();
        else await checkConnection();
      })
      .catch(() => undefined);
  }
  void checkConnection();
  return () => {
    stopped = true;
    version++;
    window.removeEventListener('online', online);
    window.removeEventListener('offline', disconnected);
    detach?.();
  };
}
