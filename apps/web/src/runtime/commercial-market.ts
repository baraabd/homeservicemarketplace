import { LAUNCH_MARKET } from '@homeservicemarketplace/contracts';

/** Multi-market simulations require a local page AND an isolated API target.
 * Installed apps may serve assets from localhost even on a production device.
 * The API independently enforces the deployment's commercial policy. */
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

export function localMarketSimulation(): boolean {
  if (!loopback.has(globalThis.location?.hostname)) return false;
  const endpoint = import.meta.env.VITE_API_URL?.trim();
  if (!endpoint) return import.meta.env.DEV;
  try {
    const url = new URL(endpoint);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      (loopback.has(url.hostname) || url.hostname.endsWith('.example.com'))
    );
  } catch {
    return false;
  }
}

export function acceptsServiceCountry(country: string | null | undefined): boolean {
  return country === LAUNCH_MARKET.countryCode || localMarketSimulation();
}
