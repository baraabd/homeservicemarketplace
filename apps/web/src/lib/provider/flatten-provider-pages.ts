import { watchClientAction } from '../technical/technical-handled';

const resources = {
  'available requests': '/v1/provider/available-requests',
  bids: '/v1/provider/bids',
  bookings: '/v1/provider/bookings',
  earnings: '/v1/provider/earnings/transactions',
} as const;

/** A repeated item violates the provider cursor contract. Keep the first
 * occurrence in server order and report only the fixed resource path. */
export function flattenProviderPages<Item extends { id: string }>(
  pages: readonly { items: Item[] }[] | undefined,
  resource: keyof typeof resources,
): Item[] {
  const items: Item[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const page of pages ?? []) {
    for (const item of page.items) {
      if (seen.has(item.id)) {
        duplicates += 1;
        continue;
      }
      seen.add(item.id);
      items.push(item);
    }
  }
  if (duplicates > 0) {
    console.error(`provider ${resource}: the server returned overlapping pages`, { duplicates });
    watchClientAction('pagination_overlap', resources[resource])(new Error());
  }
  return items;
}
