import type {
  CertifiedDirectoryPage,
  CertifiedProvider,
  PublicDirectoryListing,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { publicDirectoryPath } from './directory-paths';

export type Listing = PublicDirectoryListing | CertifiedProvider;

export function directoryAccess(signedIn: boolean) {
  return {
    guest: !signedIn,
    directory: signedIn ? '/home/directory' : publicDirectoryPath,
    endpoint: signedIn ? '/v1/me/directory' : '/v1/directory',
    scope: signedIn ? 'seeker' : 'guest',
  };
}

export async function fetchDirectoryPage(
  { guest, endpoint }: ReturnType<typeof directoryAccess>,
  filters: { group: 'craftsmen' | 'workshops'; locale: 'ar' | 'en'; city: string; cursor?: string },
  signal: AbortSignal,
) {
  const { data } = await api.get<CertifiedDirectoryPage<Listing>>(endpoint, {
    withCredentials: !guest,
    signal,
    params: { ...filters, city: filters.city || undefined },
  });
  // A misrouted web fallback can answer 200 with an HTML page or an empty object.
  // Never show a malformed response as a city with no professionals.
  if (!Array.isArray(data?.items) || !data.items.every(isListing)) {
    throw new Error('Invalid directory response');
  }
  return data;
}

function isListing(item: Listing) {
  const profile = item?.profile;
  return (
    typeof item?.handle === 'string' &&
    item.handle.length > 0 &&
    typeof profile?.displayName === 'string' &&
    typeof profile.initials === 'string' &&
    (profile.avatarUrl == null || typeof profile.avatarUrl === 'string') &&
    !!profile.area &&
    (profile.area.city == null || typeof profile.area.city === 'string') &&
    !!profile.about &&
    (profile.about.headline == null || typeof profile.about.headline === 'string') &&
    Number.isFinite(profile.standing?.ratingAvg) &&
    Number.isInteger(profile.standing.reviewCount) &&
    Number.isInteger(profile.standing.completedJobs) &&
    typeof profile.standing.verified === 'boolean' &&
    Array.isArray(item.specialties) &&
    item.specialties.every((service) => typeof service?.label === 'string')
  );
}
