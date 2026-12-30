import { Injectable } from '@nestjs/common';
import type { SearchConsoleReport, SearchConsoleRow } from '@homeservicemarketplace/contracts';
import { z } from 'zod';
import { AppConfigService } from '../../../config/app-config.service';
import { connectSearchConsole, SearchConsoleError } from './search-console.client';
import { cleanTrackingText } from './tracking-admin.privacy';
import { DAY_MS } from './tracking-admin.validation';

const LIMIT = 10;
const countryCode = z.string().regex(/^[a-z]{3}$/iu);
const traffic = z.object({
  clicks: z.number().nonnegative(),
  impressions: z.number().nonnegative(),
  ctr: z.number().min(0).max(1),
});
const metrics = traffic.extend({ position: z.number().nonnegative() });
// Successful reports can omit rows entirely when the property has no data.
const success = z.object({ error: z.never().optional() });
const totals = success.extend({ rows: z.array(metrics).max(1).optional() });
const aiTotals = success.extend({ rows: z.array(traffic).max(1).optional() });
const breakdown = success.extend({
  rows: z
    .array(metrics.extend({ keys: z.tuple([z.string().min(1).max(4096)]) }))
    .max(LIMIT)
    .optional(),
});
type Dimension = 'query' | 'page' | 'country';

// Use a separate filtered request, so long-tail brand searches can still be
// found even if none appear among the ten most-clicked queries overall.
const brand = {
  dimensionFilterGroups: [
    {
      filters: [
        { dimension: 'query', operator: 'includingRegex', expression: '(?i)(ب[أإا]مرك|bamrak)' },
      ],
    },
  ],
};

function dateRange() {
  // Google uses inclusive Pacific dates. Subtract calendar days after mapping
  // to UTC midnight to stay aligned across daylight saving time transitions.
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' }).format(
    new Date(),
  );
  const end = Date.parse(day + 'T00:00:00Z') - 3 * DAY_MS;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { startDate: iso(end - 27 * DAY_MS), endDate: iso(end) };
}

function label(dimension: Dimension, key: string): string {
  if (dimension === 'country') return countryCode.parse(key).toUpperCase();
  if (dimension === 'page') {
    const url = new URL(key);
    if (!/^https?:$/u.test(url.protocol) || !/(^|\.)bamrak\.com$/u.test(url.hostname)) {
      throw new SearchConsoleError('unavailable');
    }
    // Drop query strings, fragments and credentials. Decode escaped addresses
    // before contact redaction. Treat malformed URL encodings as private.
    try {
      key = url.origin + decodeURIComponent(url.pathname).split(/[?#]/u, 1)[0];
    } catch {
      key = url.origin + '/…';
    }
  }
  return cleanTrackingText(key.replace(/[\p{Cc}\p{Cf}]/gu, '')).slice(0, 240);
}

@Injectable()
export class SearchConsoleService {
  private cached?: { value: SearchConsoleReport; until: number };
  private pending?: Promise<SearchConsoleReport>;

  constructor(private readonly config: AppConfigService) {}

  async report(): Promise<SearchConsoleReport> {
    if (this.cached && this.cached.until > Date.now()) return this.cached.value;
    if (this.pending) return this.pending;
    this.pending = this.load().catch(
      (error: unknown): SearchConsoleReport => ({
        status: error instanceof SearchConsoleError ? error.status : 'unavailable',
      }),
    );
    try {
      const value = await this.pending;
      const ttl = value.status === 'ready' ? 30 * 60_000 : 60_000;
      this.cached = { value, until: Date.now() + ttl };
      return value;
    } finally {
      this.pending = undefined;
    }
  }

  private async load(): Promise<SearchConsoleReport> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const { siteUrl, query } = await connectSearchConsole(this.config, controller.signal);
      const range = dateRange();
      const request = { ...range, type: 'web', dataState: 'final' };
      const top = async (dimension: Dimension, filter = {}): Promise<SearchConsoleRow[]> => {
        const data = await query({
          ...request,
          dimensions: [dimension],
          rowLimit: LIMIT,
          ...filter,
        });
        return (breakdown.parse(data).rows ?? []).map(({ keys, ...row }) => ({
          ...row,
          key: label(dimension, keys[0]),
        }));
      };
      // Property totals are queried independently. Grouped rows can be omitted
      // by Google and page-level impressions use different aggregation rules.
      const [overall, queries, brandQueries, pages, countries, ai] = await Promise.all([
        query({ ...request, rowLimit: 1 }).then((data) => totals.parse(data).rows?.[0] ?? null),
        top('query'),
        top('query', brand),
        top('page'),
        top('country'),
        query({ ...request, scope: 'generativeAi', rowLimit: 1 })
          .then((data) => aiTotals.parse(data).rows?.[0] ?? null)
          .catch(() => undefined),
      ]);
      return {
        status: 'ready',
        siteUrl,
        ...range,
        fetchedAt: new Date().toISOString(),
        totals: overall,
        aiTotals: ai,
        queries,
        brandQueries,
        pages,
        countries,
      };
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }
}
