import type { SearchConsoleReport } from '@homeservicemarketplace/contracts';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';
import type { AppConfigService } from '../../../config/app-config.service';
import { readBoundedResponse } from '../../../shared/read-bounded-response';

const TOKEN_URI = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const credentials = z.object({
  siteUrl: z.enum(['sc-domain:bamrak.com', 'https://bamrak.com/', 'https://www.bamrak.com/']),
  clientEmail: z.email().max(254).endsWith('.gserviceaccount.com'),
  privateKey: z
    .string()
    .max(16_384)
    .transform((value) => value.replace(/\\n/gu, '\n')),
});
const tokenSchema = z.object({
  access_token: z
    .string()
    .max(8192)
    .regex(/^[!-~]+$/u),
});

type Failure = Exclude<SearchConsoleReport['status'], 'ready'>;
export class SearchConsoleError extends Error {
  constructor(readonly status: Failure) {
    super(status);
  }
}

// Google sometimes reports quota exhaustion as a 403. Only keep an allowlisted
// failure category, never an exception, provider payload or credential.
async function failure(response: Response, oauth: boolean): Promise<Failure> {
  const body = await readBoundedResponse(response, 16_384).catch(() => undefined);
  const reason = z
    .object({
      error: z.object({ errors: z.array(z.object({ reason: z.string() })) }),
    })
    .safeParse(body);
  if (
    response.status === 429 ||
    (reason.success &&
      reason.data.error.errors.some(({ reason }) =>
        [
          'quotaExceeded',
          'rateLimitExceeded',
          'userRateLimitExceeded',
          'dailyLimitExceeded',
        ].includes(reason),
      ))
  )
    return 'rate_limited';
  if (oauth && [400, 401].includes(response.status)) return 'invalid_config';
  if ([401, 403, 404].includes(response.status)) return 'access_denied';
  return 'unavailable';
}

export async function connectSearchConsole(config: AppConfigService, signal: AbortSignal) {
  const siteUrl = config.get('GSC_SITE_URL');
  const clientEmail = config.get('GSC_CLIENT_EMAIL');
  const privateKey = config.get('GSC_PRIVATE_KEY');
  if (!siteUrl && !clientEmail && !privateKey) throw new SearchConsoleError('not_configured');

  const parsed = credentials.safeParse({ siteUrl, clientEmail, privateKey });
  if (!parsed.success) throw new SearchConsoleError('invalid_config');
  const account = parsed.data;
  let assertion: string;
  try {
    assertion = new JwtService().sign(
      { iss: account.clientEmail, scope: SCOPE, aud: TOKEN_URI },
      { algorithm: 'RS256', expiresIn: 300, privateKey: account.privateKey },
    );
  } catch {
    throw new SearchConsoleError('invalid_config');
  }

  const response = await fetch(TOKEN_URI, {
    method: 'POST',
    redirect: 'error',
    signal,
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) throw new SearchConsoleError(await failure(response, true));
  const token = tokenSchema.parse(await readBoundedResponse(response, 16_384)).access_token;
  const property =
    'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(account.siteUrl);
  const homeUrl =
    account.siteUrl === 'sc-domain:bamrak.com' ? 'https://bamrak.com/' : account.siteUrl;

  // This helper stays private. No user-controlled origin or path receives the token.
  async function send(endpoint: string, body?: Record<string, unknown>, allowMissing = false) {
    const result = await fetch(endpoint, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (allowMissing && result.status === 404) {
      await result.body?.cancel();
      return null;
    }
    if (!result.ok) throw new SearchConsoleError(await failure(result, false));
    return readBoundedResponse(result, 96 * 1024);
  }

  return {
    siteUrl: account.siteUrl,
    homeUrl,
    query: (body: Record<string, unknown>) => send(property + '/searchAnalytics/query', body),
    sitemap: () =>
      send(property + '/sitemaps/' + encodeURIComponent(homeUrl + 'sitemap.xml'), undefined, true),
    inspectHome: () =>
      send('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
        inspectionUrl: homeUrl,
        siteUrl: account.siteUrl,
      }),
  };
}
