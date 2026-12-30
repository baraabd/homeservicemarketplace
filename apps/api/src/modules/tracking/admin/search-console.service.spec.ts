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
    expect(mock).toHaveBeenCalledTimes(7);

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
    const queries = calls.map(([endpoint, options]) => {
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
    expect(mock).toHaveBeenCalledTimes(8);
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
