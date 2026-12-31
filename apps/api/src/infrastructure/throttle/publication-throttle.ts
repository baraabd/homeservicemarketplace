import { createHash } from 'node:crypto';
import { Throttle } from '@nestjs/throttler';
import { normalizeTrackerIp } from './app-throttler.guard';

// Anonymous HTML goes through the site's publication proxy. The trusted address
// can be the same for every visitor. Separate titles without trusting arbitrary
// forwarding headers or letting unbounded path values allocate Redis keys.
// Nest still scopes the default window and quota by controller and handler.
export function publicationTracker(request: Record<string, unknown>) {
  const { ip, socket, params } = request as {
    ip?: string;
    socket?: { remoteAddress?: string };
    params?: { slug?: string; handle?: string };
  };
  const id = params?.slug ?? params?.handle ?? '';
  const address = normalizeTrackerIp(ip || socket?.remoteAddress || '');
  const partition = /^[a-z0-9-]{1,96}$/u.test(id)
    ? createHash('sha256').update(id).digest()[0] % 16
    : 0;
  return address + '/publication/' + partition;
}

export const PublicationThrottle = () => Throttle({ default: { getTracker: publicationTracker } });
