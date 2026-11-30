/** Production API cookies and CORS belong to the configured custom domain. */
export function canonicalProductionDestination(
  currentHref: string,
  canonicalOrigin: string | undefined,
): string | null {
  if (!canonicalOrigin) return null;
  try {
    const current = new URL(currentHref);
    const destination = new URL(canonicalOrigin);
    if (
      current.protocol !== 'https:' ||
      current.port ||
      !current.hostname.endsWith('.vercel.app') ||
      destination.protocol !== 'https:' ||
      destination.port ||
      destination.origin !== canonicalOrigin ||
      !destination.hostname.includes('.') ||
      /^[\d.]+$/u.test(destination.hostname) ||
      destination.hostname === 'vercel.app' ||
      destination.hostname.endsWith('.vercel.app') ||
      destination.hostname.endsWith('.localhost') ||
      current.origin === destination.origin
    )
      return null;
    // Assign URL components, never resolve an incoming //path as an authority.
    destination.pathname = current.pathname;
    destination.search = current.search;
    destination.hash = current.hash;
    return destination.href;
  } catch {
    return null;
  }
}
