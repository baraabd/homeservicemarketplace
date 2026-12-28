export type RuntimeEnvironment = 'web' | 'mobile-ios' | 'mobile-android' | 'native';

interface NativeBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

// The container injects the bridge before page scripts. A handset browser,
// installed PWA or responsive preview must retain the browser security model.
export function detectRuntime(bridge?: NativeBridge): RuntimeEnvironment {
  if (!bridge?.isNativePlatform?.()) return 'web';
  switch (bridge.getPlatform?.()) {
    case 'ios':
      return 'mobile-ios';
    case 'android':
      return 'mobile-android';
    default:
      return 'native';
  }
}

export const runtimeEnvironment = detectRuntime(
  (globalThis as { Capacitor?: NativeBridge }).Capacitor,
);
export const nativeRuntime = runtimeEnvironment !== 'web';
