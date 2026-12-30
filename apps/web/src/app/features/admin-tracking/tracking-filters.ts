import { useSearchParams } from 'react-router';
import type { TrackingAdminQuery } from '@homeservicemarketplace/contracts';

const dayMs = 86_400_000;
export const tabs = ['funnels', 'recovery', 'events', 'links', 'rules'] as const;
const iso = (date: Date) => date.toISOString().slice(0, 10);

function member<T extends string>(raw: string | null, options: readonly T[]): T | undefined {
  return options.find((value) => value === raw);
}
function date(value: string | null, fallback: string) {
  return value &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    iso(new Date(value)) === value
    ? value
    : fallback;
}

export function readFilters(query: URLSearchParams, now: Date) {
  const tab = member(query.get('tab'), tabs) ?? 'funnels';
  const preset = member(query.get('range'), ['1', '7', '30', 'custom'] as const) ?? '7';
  const today = iso(now);
  const days = preset === 'custom' ? 7 : Number(preset);
  const start = iso(new Date(now.getTime() - (days - 1) * dayMs));
  const from = preset === 'custom' ? date(query.get('from'), start) : start;
  const to = preset === 'custom' ? date(query.get('to'), today) : today;
  const valid = to >= from && Date.parse(to) - Date.parse(from) < 366 * dayMs;
  const text = (key: string) => query.get(key)?.trim() || undefined;
  const common: TrackingAdminQuery = {
    from,
    to,
    role: member(query.get('role'), ['customer', 'provider', 'visitor'] as const),
    platform: member(query.get('platform'), ['web', 'ios', 'android'] as const),
    campaign: text('campaign'),
    source: text('source'),
    linkId: text('linkId'),
    compare: query.get('compare') === 'false' ? 'false' : 'true',
  };
  const events: TrackingAdminQuery = {
    ...common,
    search: text('search'),
    category: text('category'),
    eventName: text('eventName'),
  };
  const leads: TrackingAdminQuery = {
    ...common,
    step: text('step'),
    reason: text('reason'),
    status: member(query.get('status'), [
      'in_progress',
      'abandoned',
      'needs_help',
      'completed',
      'stalled',
      'error',
      'help_requested',
    ] as const),
  };
  const cursor = text('cursor');
  const live = !cursor && query.get('live') === '1';
  return { tab, preset, today, valid, common, events, leads, cursor, live };
}

type FilterPatch = Partial<
  Record<keyof TrackingAdminQuery | 'range' | 'tab' | 'live', string | undefined>
>;
export function useFilters() {
  const [query, set] = useSearchParams();
  const filters = readFilters(query, new Date());
  function change(patch: FilterPatch, replace = false) {
    const next = new URLSearchParams(query);
    next.delete('cursor');
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    set(next, { replace, preventScrollReset: true });
  }
  function clear() {
    set({ tab: filters.tab }, { preventScrollReset: true });
  }
  return { ...filters, change, clear };
}
