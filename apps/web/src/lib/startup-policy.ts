import type { AppStartupResponse, SPLASH_DURATION } from '@homeservicemarketplace/contracts';

// Vite embeds only these numbers. Do not initialize the application or its
// authenticated HTTP client to display the first frame.
declare const __HSM_SPLASH__: Pick<typeof SPLASH_DURATION, 'min' | 'max' | 'default'>;

export async function startupSeconds(): Promise<number> {
  // A legacy development config can serve the shell without build defines.
  if (typeof __HSM_SPLASH__ === 'undefined') return 3;
  const { min, max, default: fallback } = __HSM_SPLASH__;
  const origin = import.meta.env.VITE_API_URL?.trim();
  if (!origin) return fallback;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(new URL('/v1/app/startup', origin), {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok) return fallback;
    const { splashDurationSeconds: seconds }: AppStartupResponse = await response.json();
    return Number.isInteger(seconds) && seconds >= min && seconds <= max ? seconds : fallback;
  } catch {
    // Older servers, offline launches and malformed responses cannot prevent startup.
    return fallback;
  } finally {
    window.clearTimeout(timeout);
  }
}
