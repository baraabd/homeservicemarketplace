import type { ProviderActivitySection } from '@homeservicemarketplace/contracts';
import { AppError } from '../../../shared/errors/app-error';

const required: Record<ProviderActivitySection, string> = {
  bookings: 'user:read:any',
  requests: 'user:read:any',
  bids: 'user:read:any',
  reviews: 'reviews:read',
  conversations: 'provider:messages:read',
  subscriptions: 'money:review:read',
  payments: 'money:review:read',
};

export function isActivitySection(key: string): key is ProviderActivitySection {
  return Object.hasOwn(required, key);
}

export function activitySections(granted: ReadonlySet<string>) {
  if (!granted.has('user:read:any')) return [];
  return Object.keys(required)
    .filter(isActivitySection)
    .filter((section) => granted.has(required[section]));
}

/** A cursor is only a date/id boundary. It is never used to look up a foreign row. */
export function activityBoundary(cursor?: string) {
  if (!cursor) return {};
  const [stamp, id, ...extra] = cursor.split('|');
  const at = new Date(stamp ?? '');
  if (!id || extra.length || !Number.isFinite(at.getTime()) || stamp !== at.toISOString()) {
    throw new AppError('VALIDATION_ERROR', 'Invalid activity cursor.', 400);
  }
  return { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: id } }] };
}
