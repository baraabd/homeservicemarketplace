import { TRACKING_DESTINATIONS } from '@homeservicemarketplace/contracts';
import { invitationDestination } from '../provider-invitation';
import { api } from '../api';
import { setIntendedApp } from '../intended-app';
import { nativeRuntime } from '../../runtime/environment';
import { campaign } from './attribution';
import { getChoice } from './consent';

interface LinkResolution {
  slug: string;
  destinationUrl: string;
  appDeepLink: string | null;
  channel: string;
  campaign: string;
}
function allowed(destination: string | null): destination is string {
  return !!destination && TRACKING_DESTINATIONS.some((path) => path === destination);
}

/** Resolve without identifiers. The destination itself emits an opening only
 * after consent. Never follow an arbitrary public or custom-scheme URL. */
export async function smartDestination(
  slug: string | undefined,
  surface: string | undefined,
  request: Request,
) {
  if (
    !slug ||
    !/^[a-z0-9][a-z0-9-]{1,62}$/u.test(slug) ||
    (surface && !['customer', 'provider'].includes(surface))
  )
    return '/select';
  try {
    const link = new URL(request.url);
    const invitation = invitationDestination(link.pathname, link.search);
    if (invitation) return invitation;
    const { data } = await api.get<LinkResolution>('/v1/tracking/resolve/' + slug, {
      signal: request.signal,
      withCredentials: false,
      timeout: 5000,
    });
    if (request.signal.aborted || data.slug !== slug || !allowed(data.destinationUrl))
      return '/select';
    const destination =
      nativeRuntime && allowed(data.appDeepLink) ? data.appDeepLink : data.destinationUrl;
    const role =
      surface ??
      (destination.startsWith('/provider') || destination === '/explore/pro'
        ? 'provider'
        : undefined);
    if (role) setIntendedApp(role === 'provider' ? 'provider' : 'seeker');
    const search = new URLSearchParams({
      bm_link: slug,
      utm_source: data.channel,
      utm_campaign: data.campaign,
    });
    const passthrough = campaign(link.searchParams, getChoice().marketing);
    for (const [key, value] of Object.entries(passthrough)) {
      if (key === 'source' || key === 'campaign') continue;
      search.set(key.endsWith('clid') ? key : 'utm_' + key, value);
    }
    return destination + '?' + search.toString();
  } catch {
    return '/select';
  }
}
