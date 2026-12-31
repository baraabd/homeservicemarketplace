import type {
  SearchConsoleInsights,
  SearchConsoleIssue,
  SearchConsoleMetrics,
} from '@homeservicemarketplace/contracts';
import { z } from 'zod';
import { type connectSearchConsole, SearchConsoleError } from './search-console.client';
import { DAY_MS } from './tracking-admin.validation';

type Client = Awaited<ReturnType<typeof connectSearchConsole>>;
type Range = { startDate: string; endDate: string };

// A bounded list independent of Google's ten most-clicked terms. Literal terms
// only, so no search text supplied by an operator can become a regular expression.
const terms = [
  'بأمرك',
  'بامرك',
  'بإمرك',
  'bamrak',
  'b amrak',
  'baamrak',
  'بأمرك سوريا',
  'بامرك سوريا',
  'منصة بأمرك',
  'منصة بامرك',
  'تطبيق بأمرك',
  'تطبيق بامرك',
  'بأمرك للخدمات المنزلية',
  'خدمات منزلية في دمشق',
  'خدمات منزلية في حلب',
  'كهربائي في دمشق',
  'فني تكييف في حلب',
  'تنظيف منازل في حمص',
  'نجار في اللاذقية',
  'تمديدات صحية في حماة',
  'صيانة أجهزة منزلية في طرطوس',
];
// RE2 uses ASCII word boundaries. Match whole Arabic or Latin brand tokens,
// including Arabic vowel marks and tatweel, without matching Biamrak.
// This spelling filter captures possible brand interest, not user intent.
const marks = '[\u0640\u064b-\u065f\u0670]*';
const arabic = ['ب', '[أإا]', 'م', 'ر', 'ك'].join(marks) + marks;
export const brandFilter = {
  dimension: 'query',
  operator: 'includingRegex',
  expression: String.raw`(?i)(^|[^\p{L}\p{N}])(${arabic}|bamrak|baamrak|b[ ._-]+aa?mrak)($|[^\p{L}\p{N}])`,
};

type Filter = { dimension: string; operator: string; expression: string };
const syria = { dimension: 'country', operator: 'equals', expression: 'syr' };
const phone = { dimension: 'device', operator: 'equals', expression: 'MOBILE' };
const tracked = {
  dimension: 'query',
  operator: 'includingRegex',
  expression: '(?i)^(' + terms.join('|') + ')$',
};

export const traffic = z.object({
  clicks: z.number().nonnegative(),
  impressions: z.number().nonnegative(),
  ctr: z.number().min(0).max(1),
});
export const metrics = traffic.extend({ position: z.number().nonnegative() });
export const success = z.object({ error: z.never().optional() });
export const totals = success.extend({ rows: z.array(metrics).max(1).optional() });

const watchRows = success.extend({
  rows: z
    .array(metrics.extend({ keys: z.tuple([z.string().max(100)]) }))
    .max(50)
    .optional(),
});
const count = z
  .union([z.number(), z.string().regex(/^\d+$/u).transform(Number)])
  .pipe(z.int().nonnegative());
const timestamp = z.union([z.iso.datetime({ offset: true }), z.iso.date()]);
const sitemap = success.extend({
  path: z.string(),
  isPending: z.boolean().optional(),
  errors: count.optional(),
  warnings: count.optional(),
  lastDownloaded: timestamp.optional(),
});
const inspection = success.extend({
  inspectionResult: z.object({
    indexStatusResult: z.object({
      verdict: z.string().optional(),
      lastCrawlTime: timestamp.optional(),
      googleCanonical: z.string().max(4096).optional(),
    }),
  }),
});

async function readSitemap(client: Client): Promise<NonNullable<SearchConsoleInsights['sitemap']>> {
  const data = await client.sitemap();
  if (data === null) return { state: 'not_listed' };
  const { path, isPending, errors, warnings, lastDownloaded } = sitemap.parse(data);
  if (path !== client.homeUrl + 'sitemap.xml') throw new SearchConsoleError('unavailable');
  const state = isPending
    ? 'pending'
    : errors
      ? 'errors'
      : lastDownloaded && errors === 0
        ? 'processed'
        : 'unknown';
  return { state, errors, warnings, lastDownloaded };
}

async function inspectHome(client: Client): Promise<NonNullable<SearchConsoleInsights['home']>> {
  const result = inspection.parse(await client.inspectHome()).inspectionResult.indexStatusResult;
  const { verdict, googleCanonical, lastCrawlTime } = result;
  return {
    verdict:
      verdict === 'PASS' || verdict === 'NEUTRAL' || verdict === 'FAIL' ? verdict : 'UNKNOWN',
    lastCrawlTime,
    // Never return the raw canonical or inspection response. The canonical
    // selected by Google could be unrelated or carry private query strings.
    canonicalMatches:
      googleCanonical === undefined ? undefined : googleCanonical === client.homeUrl,
  };
}

export async function searchInsights(
  client: Client,
  range: Range,
  current: SearchConsoleMetrics | null,
  brandQueriesIssue?: SearchConsoleIssue,
): Promise<SearchConsoleInsights> {
  const shifted = (date: string) =>
    new Date(Date.parse(date + 'T00:00:00Z') - 28 * DAY_MS).toISOString().slice(0, 10);
  const previous = { startDate: shifted(range.startDate), endDate: shifted(range.endDate) };
  const failures: SearchConsoleInsights['failures'] = {};
  if (brandQueriesIssue) failures.syriaBrand = brandQueriesIssue;
  async function optional<T>(part: keyof typeof failures, run: () => Promise<T>) {
    try {
      return await run();
    } catch (error) {
      failures[part] = error instanceof SearchConsoleError ? error.status : 'unavailable';
      return undefined;
    }
  }

  const web = { type: 'web', dataState: 'final' };
  const aggregate = async (window: Range, filter?: Filter) => {
    const data = await client.query({
      ...web,
      ...window,
      rowLimit: 1,
      ...(filter && { dimensionFilterGroups: [{ filters: [syria, filter] }] }),
    });
    return totals.parse(data).rows?.[0] ?? null;
  };
  // Ask for filtered totals directly. Summing the ten disclosed rows would
  // undercount traffic and give misleading average positions.
  const compareSyria = async (filter: Filter) => {
    const [now, then] = await Promise.all([aggregate(range, filter), aggregate(previous, filter)]);
    return { current: now, previous: then };
  };
  const watch = async (window: Range) => {
    const data = await client.query({
      ...web,
      ...window,
      dimensions: ['query'],
      rowLimit: 50,
      dimensionFilterGroups: [{ filters: [syria, tracked] }],
    });
    const rows = new Map<string, SearchConsoleMetrics>();
    for (const { keys, ...metrics } of watchRows.parse(data).rows ?? []) {
      const term = keys[0].toLowerCase();
      if (terms.includes(term)) rows.set(term, metrics);
    }
    return rows;
  };

  const [site, syriaMobile, syriaQueries, map, home, syriaBrand] = await Promise.all([
    optional('site', async () => ({ current, previous: await aggregate(previous) })),
    optional('syriaMobile', () => compareSyria(phone)),
    optional('syriaQueries', async () => {
      const [now, then] = await Promise.all([watch(range), watch(previous)]);
      return terms.map((query) => ({
        query,
        current: now.get(query) ?? null,
        previous: then.get(query) ?? null,
      }));
    }),
    optional('sitemap', () => readSitemap(client)),
    optional('home', () => inspectHome(client)),
    brandQueriesIssue ? undefined : optional('syriaBrand', () => compareSyria(brandFilter)),
  ]);
  return {
    previousStart: previous.startDate,
    previousEnd: previous.endDate,
    site,
    syriaMobile,
    syriaBrand,
    syriaQueries,
    sitemap: map,
    home,
    homeUrl: client.homeUrl,
    failures,
  };
}
