import { api } from '../../../../lib/api';
import { isAreaSlug, type RequestArea } from '../../../../runtime/neighborhood-route';

function isLabel(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 200 &&
    !/[<>\r\n\u202a-\u202e\u2066-\u2069]/u.test(value)
  );
}

function readPlace(input: unknown) {
  if (!input || typeof input !== 'object') return null;
  const { slug, labelAr, labelEn } = input as Record<string, unknown>;
  if (!isAreaSlug(slug) || !isLabel(labelAr) || !(labelEn === null || isLabel(labelEn)))
    return null;
  return { slug, ar: labelAr.trim(), en: (labelEn ?? labelAr).trim() };
}

async function lookup(parts: string[], signal: AbortSignal) {
  if (!parts.every(isAreaSlug)) return null;
  const { data, status } = await api.get<unknown>('/v1/neighborhoods/' + parts.join('/'), {
    withCredentials: false,
    signal,
    timeout: 8000,
    validateStatus: (code) => code === 200 || code === 404 || code === 410,
  });
  return status === 200 && data && typeof data === 'object'
    ? (data as Record<string, unknown>)
    : null;
}

export async function listNeighborhoods(city: string, signal: AbortSignal) {
  const data = await lookup([city], signal);
  if (!Array.isArray(data?.neighborhoods)) return [];
  return data.neighborhoods.slice(0, 100).flatMap((item) => {
    const place = readPlace(item);
    return place ? [place] : [];
  });
}

export async function requestArea(area: RequestArea, signal: AbortSignal) {
  const parts = [area.city, area.neighborhood];
  if (area.service !== null) parts.push(area.service);
  const data = await lookup(parts, signal);
  if (data?.acceptsRequests !== true || data.service !== area.service) return null;
  const city = readPlace(data.city);
  const neighborhood = readPlace(data.neighborhood);
  if (city?.slug !== area.city || neighborhood?.slug !== area.neighborhood) return null;
  return { city, neighborhood, service: area.service };
}
