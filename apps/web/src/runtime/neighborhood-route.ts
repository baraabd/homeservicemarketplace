export const NEIGHBORHOOD_REQUEST = '/r/customer/neighborhood/';
export type RequestArea = { city: string; neighborhood: string; service: string | null };

export function isAreaSlug(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)
  );
}

// Match the original spelling, before a URL parser or router can decode a
// separator or normalize a relative segment. No arbitrary return destination.
export function parseNeighborhoodRequest(path: string): RequestArea | null {
  if (!path.startsWith(NEIGHBORHOOD_REQUEST)) return null;
  const parts = path.slice(NEIGHBORHOOD_REQUEST.length).split('/');
  if ((parts.length !== 2 && parts.length !== 3) || !parts.every(isAreaSlug)) return null;
  const [city, neighborhood, service] = parts;
  return { city, neighborhood, service: service ?? null };
}
