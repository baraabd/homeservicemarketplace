import { generateKeyPairSync } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import type { AppConfigService } from '../../../config/app-config.service';
import { SearchConsoleService } from './search-console.service';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const env = {
  GSC_SITE_URL: 'sc-domain:bamrak.com',
  GSC_CLIENT_EMAIL: 'search-reader@my-project.iam.gserviceaccount.com',
  GSC_PRIVATE_KEY: privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString()
    .replaceAll('\n', '\\n'),
};
const access = () => Response.json({ access_token: 'oauth-test-token' });
const metric = { clicks: 2, impressions: 8, ctr: 0.25, position: 4.5 };
const now = new Date('2026-03-10T05:30:00Z'); // March 9 in California, after the DST switch.

function service(settings: Partial<typeof env> = env) {
  return new SearchConsoleService({
    get: (name: keyof typeof env) => settings[name],
  } as AppConfigService);
}

describe('Search Console admin report', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now });
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('distinguishes missing and invalid credentials without contacting Google', async () => {
    expect(await service({}).report()).toEqual({ status: 'not_configured' });
    for (const settings of [
      { GSC_SITE_URL: env.GSC_SITE_URL },
      { ...env, GSC_SITE_URL: 'https://bamrak.com.evil.example/' },
      { ...env, GSC_CLIENT_EMAIL: 'wrong@example.org' },
      { ...env, GSC_PRIVATE_KEY: 'bad-key' },
    ])
      expect(await service(settings).report()).toEqual({ status: 'invalid_config' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('signs the read-only request and coalesces a bounded 28-day report across admins', async () => {
    const mock = jest.mocked(fetch);
    const rows = (key: string) =>
      Response.json({ rows: [{ ...metric, keys: [key], extra: 'private' }] });
    mock
      .mockResolvedValueOnce(access())
      .mockResolvedValueOnce(Response.json({ rows: [{ ...metric, impressions: 99 }] }))
      .mockResolvedValueOnce(rows('صيانة test@example.org 00963911222333'))
      .mockResolvedValueOnce(rows('بأمرك'))
      .mockResolvedValueOnce(rows('https://bamrak.com/services/cleaning?token=private#hidden'))
      .mockResolvedValueOnce(rows('syr'))
      .mockResolvedValueOnce(Response.json({ rows: [{ clicks: 1, impressions: 5, ctr: 0.2 }] }));
    const instance = service();
    const [report, concurrent] = await Promise.all([instance.report(), instance.report()]);
    expect(concurrent).toEqual(report);
    expect(await instance.report()).toEqual(report);
    expect(mock).toHaveBeenCalledTimes(16);

    const [[url, options], ...calls] = mock.mock.calls;
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(options).toMatchObject({ method: 'POST', redirect: 'error' });
    const body = options?.body as URLSearchParams;
    expect(body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const claims = new JwtService().verify(body.get('assertion')!, {
      publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      algorithms: ['RS256'],
    });
    expect(claims).toMatchObject({
      iss: env.GSC_CLIENT_EMAIL,
      scope: 'https://www.googleapis.com/auth/webmasters.readonly',
      aud: url,
    });
    expect(claims.exp - claims.iat).toBe(300);
    expect(claims).not.toHaveProperty('sub');
    const queries = calls.slice(0, 6).map(([endpoint, options]) => {
      expect(endpoint).toBe(
        'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Abamrak.com/searchAnalytics/query',
      );
      expect(options).toMatchObject({
        headers: { Authorization: 'Bearer oauth-test-token' },
        method: 'POST',
        redirect: 'error',
      });
      const data = JSON.parse(String(options?.body));
      expect(data).toMatchObject({
        startDate: '2026-02-07',
        endDate: '2026-03-06',
        type: 'web',
        dataState: 'final',
      });
      return data;
    });
    expect(queries[0]).not.toHaveProperty('dimensions');
    expect(queries[1]).toMatchObject({ dimensions: ['query'], rowLimit: 10 });
    expect(queries[2].dimensionFilterGroups[0].filters[0]).toMatchObject({
      dimension: 'query',
      operator: 'includingRegex',
      expression: expect.stringContaining('bamrak'),
    });
    // RE2's case flag is supplied through JavaScript flags for this fixture.
    const brandExpression = queries[2].dimensionFilterGroups[0].filters[0].expression;
    expect(brandExpression.startsWith('(?i)')).toBe(true);
    const brandPattern = new RegExp(brandExpression.slice(4), 'iu');
    for (const term of [
      'منصة بأمرك',
      'بَأَمْرِكَ',
      'بـامرك',
      'بإمرك',
      'BAmrak.com',
      'Baamrak',
      'B Amrak Syria',
    ]) {
      expect(brandPattern.test(term)).toBe(true);
    }
    for (const term of ['biamrak.com', 'xBamrak', 'BamrakNews', 'بأمركم', 'كهربائي حلب']) {
      expect(brandPattern.test(term)).toBe(false);
    }
    expect(queries[3].dimensions).toEqual(['page']);
    expect(queries[4].dimensions).toEqual(['country']);
    expect(queries[5]).toMatchObject({ scope: 'generativeAi', rowLimit: 1 });
    expect(report).toMatchObject({
      status: 'ready',
      totals: { ...metric, impressions: 99 },
      aiTotals: { clicks: 1, impressions: 5, ctr: 0.2 },
      queries: [{ ...metric, key: expect.stringContaining('صيانة') }],
      brandQueries: [{ ...metric, key: 'بأمرك' }],
      pages: [{ ...metric, key: 'https://bamrak.com/services/cleaning' }],
      countries: [{ ...metric, key: 'SYR' }],
      fetchedAt: now.toISOString(),
    });
    expect(JSON.stringify(report)).not.toMatch(
      /private|test@example|009639|oauth|hidden|gserviceaccount/,
    );
    jest.advanceTimersByTime(30 * 60_000);
    expect(await instance.report()).toEqual({ status: 'unavailable' });
    expect(mock).toHaveBeenCalledTimes(17);
  });

  it('preserves empty reports and omits unavailable AI data without fabricating traffic', async () => {
    const mock = jest.mocked(fetch).mockResolvedValueOnce(access());
    for (let i = 0; i < 5; i++)
      mock.mockResolvedValueOnce(Response.json({ responseAggregationType: 'byProperty' }));
    mock.mockResolvedValueOnce(Response.json({ error: 'unsupported' }, { status: 400 }));
    expect(await service({ ...env, GSC_SITE_URL: 'https://bamrak.com/' }).report()).toMatchObject({
      status: 'ready',
      totals: null,
      queries: [],
      brandQueries: [],
      countries: [],
      pages: [],
    });
    expect(mock.mock.calls[1][0]).toContain('/https%3A%2F%2Fbamrak.com%2F/');
  });

  it.each([
    [403, 'forbidden', 'access_denied'],
    [403, 'quotaExceeded', 'rate_limited'],
    [429, 'unknown', 'rate_limited'],
    [503, 'unknown', 'unavailable'],
  ] as const)(
    'handles HTTP %i %s without disclosing upstream details',
    async (status, reason, expected) => {
      const mock = jest
        .mocked(fetch)
        .mockResolvedValueOnce(access())
        .mockImplementation(async () =>
          Response.json({ error: { message: 'do not expose', errors: [{ reason }] } }, { status }),
        );
      const instance = service();
      expect(await instance.report()).toEqual({ status: expected });
      expect(await instance.report()).toEqual({ status: expected });
      expect(mock).toHaveBeenCalledTimes(7);
      jest.advanceTimersByTime(60_000);
      mock.mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }));
      expect(await instance.report()).toEqual({ status: 'invalid_config' });
      expect(mock).toHaveBeenCalledTimes(8);
    },
  );

  it('bounds response sizes and validates provider data', async () => {
    const mock = jest.mocked(fetch);
    mock.mockResolvedValueOnce(Response.json({ access_token: 'x'.repeat(17_000) }));
    expect(await service().report()).toEqual({ status: 'unavailable' });
    mock
      .mockResolvedValueOnce(access())
      .mockImplementation(async () => Response.json({ rows: [{ ...metric, ctr: 50 }] }));
    expect(await service().report()).toEqual({ status: 'unavailable' });
    mock
      .mockResolvedValueOnce(access())
      .mockImplementation(async () => Response.json({ error: 'invalid' }));
    expect(await service().report()).toEqual({ status: 'unavailable' });
  });

  it('applies one deadline to the entire refresh', async () => {
    jest.mocked(fetch).mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const report = service().report();
    await jest.advanceTimersByTimeAsync(8000);
    expect(await report).toEqual({ status: 'unavailable' });
  });
});

describe('Search Console comparison and coverage', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now });
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(access());
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('uses separate consecutive windows, compares Syria mobile and tracks exact queries beyond the top ten', async () => {
    const mock = jest.mocked(fetch);
    const previous = { ...metric, clicks: 1 };
    const queries: Record<string, unknown>[] = [];
    mock.mockImplementation(async (url, init) => {
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer oauth-test-token' });
      expect(init?.redirect).toBe('error');
      if (String(url).includes('/sitemaps/')) {
        expect(url).toBe(
          'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Abamrak.com/sitemaps/https%3A%2F%2Fbamrak.com%2Fsitemap.xml',
        );
        expect(init?.method).toBe('GET');
        return Response.json({
          path: 'https://bamrak.com/sitemap.xml',
          lastDownloaded: '2026-03-01T04:30:00Z',
          errors: '0',
          warnings: '2',
          contents: [{ indexed: 999999 }],
        });
      }
      const body = JSON.parse(String(init?.body));
      if (String(url).includes('/urlInspection/')) {
        expect(url).toBe('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect');
        expect(body).toEqual({ inspectionUrl: 'https://bamrak.com/', siteUrl: env.GSC_SITE_URL });
        return Response.json({
          inspectionResult: {
            indexStatusResult: {
              verdict: 'PASS',
              lastCrawlTime: '2026-03-03T08:13:00Z',
              googleCanonical: 'https://unrelated.invalid/?private=1',
              coverageState: 'private',
            },
          },
        });
      }
      queries.push(body);
      const row = body.startDate === '2026-01-10' ? previous : metric;
      if (body.rowLimit === 50)
        return Response.json({
          rows: [
            { ...row, keys: ['فني تكييف في حلب'] },
            { ...row, keys: ['private'] },
          ],
        });
      if (body.dimensions) return Response.json({});
      return Response.json({ rows: [row] });
    });
    const report = await service().report();
    if (report.status !== 'ready') throw new Error('Missing report');
    expect(report.insights).toMatchObject({
      previousStart: '2026-01-10',
      previousEnd: '2026-02-06',
      site: { current: metric, previous },
      syriaMobile: { current: metric, previous },
      syriaBrand: { current: metric, previous },
      failures: {},
      sitemap: {
        state: 'processed',
        errors: 0,
        warnings: 2,
        lastDownloaded: '2026-03-01T04:30:00Z',
      },
      home: { verdict: 'PASS', canonicalMatches: false, lastCrawlTime: '2026-03-03T08:13:00Z' },
    });
    expect(report.insights?.syriaQueries?.length).toBeGreaterThan(10);
    expect(report.insights?.syriaQueries).toContainEqual({
      query: 'فني تكييف في حلب',
      current: metric,
      previous,
    });
    expect(report.insights?.syriaQueries).toContainEqual({
      query: 'بأمرك',
      current: null,
      previous: null,
    });
    expect(queries.slice(6).map((q) => q.endDate)).toEqual([
      '2026-02-06',
      '2026-03-06',
      '2026-02-06',
      '2026-03-06',
      '2026-02-06',
      '2026-03-06',
      '2026-02-06',
    ]);
    const country = { dimension: 'country', operator: 'equals', expression: 'syr' };
    for (const request of queries.slice(7, 9))
      expect(request).toMatchObject({
        dataState: 'final',
        type: 'web',
        rowLimit: 1,
        dimensionFilterGroups: [
          { filters: [country, { dimension: 'device', operator: 'equals', expression: 'MOBILE' }] },
        ],
      });
    for (const request of queries.slice(9, 11))
      expect(request).toMatchObject({
        dataState: 'final',
        type: 'web',
        dimensions: ['query'],
        rowLimit: 50,
        dimensionFilterGroups: [
          {
            filters: [
              country,
              {
                dimension: 'query',
                operator: 'includingRegex',
                expression: expect.stringMatching(/^\(\?i\)\^.*حلب.*\$$/u),
              },
            ],
          },
        ],
      });
    for (const request of queries.slice(11)) {
      expect(request).toMatchObject({
        dataState: 'final',
        type: 'web',
        rowLimit: 1,
        dimensionFilterGroups: [
          {
            filters: [
              country,
              {
                dimension: 'query',
                operator: 'includingRegex',
                expression: expect.stringContaining('bamrak'),
              },
            ],
          },
        ],
      });
      expect(request).not.toHaveProperty('dimensions');
    }
    expect(JSON.stringify(report)).not.toMatch(/unrelated|private|999999|oauth-test-token/);
  });

  it('preserves working sections on partial failure, distinguishes absence and stays in the configured prefix', async () => {
    const mock = jest.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/sitemaps/')) {
        expect(url).toContain('https%3A%2F%2Fwww.bamrak.com%2Fsitemap.xml');
        return new Response(null, { status: 404 });
      }
      const body = JSON.parse(String(init?.body));
      if (body.inspectionUrl) {
        expect(body.inspectionUrl).toBe('https://www.bamrak.com/');
        return Response.json({ error: { message: 'sensitive' } }, { status: 403 });
      }
      if (body.rowLimit === 50) return Response.json({ error: 'sensitive' }, { status: 429 });
      return Response.json({});
    });
    const report = await service({ ...env, GSC_SITE_URL: 'https://www.bamrak.com/' }).report();
    expect(report).toMatchObject({
      status: 'ready',
      totals: null,
      insights: {
        homeUrl: 'https://www.bamrak.com/',
        sitemap: { state: 'not_listed' },
        site: { current: null, previous: null },
        failures: { syriaQueries: 'rate_limited', home: 'access_denied' },
      },
    });
    expect(mock).toHaveBeenCalledTimes(16);
    expect(JSON.stringify(report)).not.toMatch(/sensitive|NEUTRAL|oauth-test-token/);
  });

  it('keeps global data available when the brand query filter fails without repeating the failed filter', async () => {
    const mock = jest.mocked(fetch).mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.rowLimit === 10 && body.dimensionFilterGroups)
        return Response.json({ error: 'sensitive' }, { status: 429 });
      return Response.json(body.dimensions ? {} : { rows: [metric] });
    });
    const report = await service().report();
    expect(report).toMatchObject({
      status: 'ready',
      totals: metric,
      brandQueries: [],
      brandQueriesIssue: 'rate_limited',
      insights: { failures: { syriaBrand: 'rate_limited' } },
    });
    if (report.status !== 'ready') throw new Error('Missing report');
    expect(report.insights?.syriaBrand).toBeUndefined();
    expect(mock).toHaveBeenCalledTimes(14);
    expect(JSON.stringify(report)).not.toContain('sensitive');
  });

  it('does not replace missing brand positions with mobile or site totals', async () => {
    jest.mocked(fetch).mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (
        body.rowLimit === 1 &&
        body.dimensionFilterGroups?.[0]?.filters?.[1]?.dimension === 'query'
      )
        return Response.json(body.startDate === '2026-01-10' ? { rows: [metric] } : {});
      return Response.json(body.dimensions ? {} : { rows: [metric] });
    });
    expect(await service().report()).toMatchObject({
      status: 'ready',
      totals: metric,
      insights: { syriaBrand: { current: null, previous: metric } },
    });
  });

  it('rejects sitemap data for another domain and invalid inspection timestamps', async () => {
    jest.mocked(fetch).mockImplementation(async (url) => {
      if (String(url).includes('/sitemaps/'))
        return Response.json({ path: 'https://other.invalid/sitemap.xml', errors: 0 });
      if (String(url).includes('/urlInspection/'))
        return Response.json({
          inspectionResult: { indexStatusResult: { verdict: 'PASS', lastCrawlTime: 'invalid' } },
        });
      return Response.json({});
    });
    expect(await service().report()).toMatchObject({
      status: 'ready',
      insights: { failures: { home: 'unavailable', sitemap: 'unavailable' } },
    });
  });
});
