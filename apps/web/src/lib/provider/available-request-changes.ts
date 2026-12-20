import { hashKey, type InfiniteData } from '@tanstack/react-query';
import type {
  ProviderAvailableRequestListResponse as Page,
  ProviderAvailableRequestSummary as Item,
} from '@homeservicemarketplace/contracts';

// Invalidations carry only IDs. No event is ever used as data or permission.
// Tie a scoped request to exactly one cached snapshot and one fetch cycle.
// A delayed, retried or otherwise unrecognised read falls back to a full scan.
const hints = new WeakMap<object, readonly string[]>();
export function withAvailableRequestHints(
  snapshots: object[],
  ids: readonly string[],
  invalidate: () => Promise<void>,
) {
  for (const snapshot of snapshots) hints.set(snapshot, ids);
  try {
    return invalidate();
  } finally {
    for (const snapshot of snapshots) hints.delete(snapshot);
  }
}

export type RequestPages = InfiniteData<Page, string | undefined>;
export const availableRequestHints = (snapshot: RequestPages) => hints.get(snapshot);

function newestFirst(left: Item, right: Item) {
  if (left.createdAt !== right.createdAt) return left.createdAt > right.createdAt ? -1 : 1;
  return left.id === right.id ? 0 : left.id > right.id ? -1 : 1;
}

/** Preserve every scan cursor, including cursors for empty pages. Insert an
 * arrival at its natural position, replace existing rows by ID and drop
 * changes the server no longer allows. Older, not-yet-loaded rows belong
 * to a future page. Access changes and ambiguous boundaries force a rescan. */
export function applyAvailableRequestChanges(
  previous: RequestPages,
  ids: readonly string[],
  delta: Page,
): Map<string | undefined, Page> | null {
  const { pages, pageParams } = previous;
  const first = pages[0];
  const changed = new Set(ids);
  if (
    !first ||
    delta.nextCursor !== null ||
    delta.items.some((item) => !changed.has(item.id)) ||
    new Set(delta.items.map((row) => row.id)).size !== delta.items.length ||
    hashKey([first.mapAccess]) !== hashKey([delta.mapAccess]) ||
    (delta.items.length && first.canInquireBeforeBid !== delta.canInquireBeforeBid)
  )
    return null;

  const pending = [...delta.items].sort(newestFirst);
  const updated = new Map<string | undefined, Page>();
  let cursor = 0;
  for (const [index, page] of pages.entries()) {
    const end = page.items.at(-1);
    const additions: Item[] = [];
    while (cursor < pending.length) {
      const row = pending[cursor];
      if (page.nextCursor !== null && (!end || newestFirst(row, end) > 0)) break;
      additions.push(row);
      cursor++;
    }
    const kept = page.items.filter((item) => !changed.has(item.id));
    if (!additions.length && kept.length === page.items.length) {
      updated.set(pageParams[index], page);
    } else {
      // Rebase via the normal scan before a busy first page grows unbounded.
      if (kept.length + additions.length > 200) return null;
      updated.set(pageParams[index], { ...page, items: [...kept, ...additions].sort(newestFirst) });
    }
  }
  // An opaque continuation may lie beyond its last *visible* request.
  if (cursor < pending.length) return null;
  return updated;
}
