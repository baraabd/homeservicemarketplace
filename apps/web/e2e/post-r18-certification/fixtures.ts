import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
  type Response,
} from '@playwright/test';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { isAbsolute, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PaymentIntentWireV1 } from '@homeservicemarketplace/contracts';
import {
  readFaultManifest,
  captureBrowserFault,
  faultMarker,
  type BrowserFault,
  type BrowserFaultManifest,
} from '../../../../scripts/production/cross-role-certification/browser-faults.cjs';
import { newJar, api, realApiCsrfCookieName, type Account } from '../real-api';
import { observeFailureReadiness } from './failure-readiness';

export { expect };
export const API = process.env.E2E_REAL_API ?? '';
export const WEB = process.env.R35_BROWSER_BASE_URL ?? '';
export const VERSION = { contractVersion: 'hsm.money.v1' } as const;
export type Effect = 'SUSPEND_SUBSCRIPTION' | 'CANCEL_SUBSCRIPTION';
export type Actor = 'provider' | 'seeker' | 'outsider' | 'payer' | 'admin' | 'recorder';
// Match the actual fixture memberships and bare /login destination policy:
// outsider is another provider; recorder holds both provider and admin roles.
const ACTOR_LANDING: Record<Actor, string> = {
  provider: '/provider',
  seeker: '/home',
  outsider: '/provider',
  payer: '/provider',
  admin: '/admin',
  recorder: '/select',
};
export interface Credential {
  email: string;
  password: string;
  userId: string;
  profileId: string;
  otpFile: string;
}
export interface Purchase {
  intent: PaymentIntentWireV1;
  planVersionId: string;
  confirmationId: string;
  subscriptionId: string;
  periodId: string;
  receiptAssetId: string;
  receiptVersionId: string;
  policyVersion: string;
  effect: Effect;
}
interface Project {
  accounts: Record<Actor, Credential>;
  purchases: Record<Effect, Purchase>;
}
interface Credentials {
  schemaVersion: number;
  scope: string;
  apiUrl: string;
  authCookiePrefix: string;
  projects: Record<string, Project>;
}
interface Delivery {
  id: string;
  code: string;
  createdAt: string | null;
  transport: string;
}
export interface Session {
  context: BrowserContext;
  page: Page;
  account: Account & { userId: string };
  actor: Actor;
}

function privateJson<T>(path: string): T {
  const root = process.env.R35_BROWSER_PRIVATE_DIR ?? '';
  if (!isAbsolute(path) || !isAbsolute(root) || dirname(resolve(path)) !== resolve(root))
    throw new Error(
      'R35 credentials and generated OTPs must stay in the approved private directory.',
    );
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const metadata = fstatSync(fd);
    if (!metadata.isFile() || (metadata.mode & 0o777) !== 0o600 || metadata.size > 2 * 1024 * 1024)
      throw new Error('R35 credentials and OTP files must be bounded regular mode-0600 files.');
    return JSON.parse(readFileSync(fd, 'utf8')) as T;
  } finally {
    closeSync(fd);
  }
}
export function isCall(method: string, path: string) {
  return (response: Response) => {
    const url = new URL(response.url());
    return (
      url.origin === new URL(API).origin &&
      url.pathname === path &&
      response.request().method() === method
    );
  };
}
export async function refreshJar(session: Session) {
  session.account.jar.clear();
  for (const cookie of await session.context.cookies(API))
    session.account.jar.set(cookie.name, cookie.value);
}
export async function request<T = Record<string, unknown>>(
  session: Session,
  path: string,
  options: { method?: string; body?: unknown; key?: string } = {},
) {
  if (!path.startsWith('/v1/') || path.includes('://'))
    throw new Error('R35 requests stay on the bound API.');
  const cookies = await session.context.cookies(API);
  const csrf = cookies.find((cookie) => cookie.name === realApiCsrfCookieName())?.value;
  const response = await session.context.request.fetch(API + path, {
    method: options.method ?? 'GET',
    data: options.body,
    headers: {
      Origin: WEB,
      'X-Client-Kind': 'web',
      ...(csrf ? { 'X-CSRF-Token': decodeURIComponent(csrf) } : {}),
      ...(options.key ? { 'Idempotency-Key': options.key } : {}),
    },
    maxRedirects: 0,
    failOnStatusCode: false,
  });
  const text = await response.text();
  return {
    status: response.status(),
    body: (text ? JSON.parse(text) : null) as T,
    headers: response.headers(),
  };
}
export async function command<T>(
  session: Session,
  path: string,
  body: unknown,
  status: number,
  key = 'r35-' + randomUUID(),
): Promise<T> {
  const response = await request<T>(session, path, { method: 'POST', body, key });
  expect(response.status, `${path.split('?')[0]} must use the real API`).toBe(status);
  return response.body;
}

export class World {
  readonly sessions = new Map<Actor, Session>();
  readonly ownedContexts = new Set<BrowserContext>();
  readonly faults: string[] = [];
  private readonly browserFaults: BrowserFault[] = [];
  private readonly faultManifest: BrowserFaultManifest;
  private faultLifecyclePhase: 'ACTIVE' | 'CLOSING_CONTEXT' = 'ACTIVE';
  private readonly readiness = new Map<Actor, ReturnType<typeof observeFailureReadiness>>();
  readonly project: Project;
  constructor(
    private readonly browser: Browser,
    private readonly engine: string,
  ) {
    this.faultManifest = readFaultManifest(
      process.env.R35_BROWSER_FAULT_MANIFEST ?? '',
      process.env.R35_BROWSER_FAULT_MANIFEST_SHA256 ?? '',
      WEB,
    );
    const credentials = privateJson<Credentials>(process.env.R35_BROWSER_CREDENTIALS_FILE ?? '');
    if (
      credentials.schemaVersion !== 1 ||
      credentials.apiUrl !== API ||
      credentials.authCookiePrefix !== process.env.E2E_AUTH_COOKIE_PREFIX ||
      !credentials.projects[engine]
    )
      throw new Error('R35 credentials must match this API, cookie prefix and browser engine.');
    if (
      credentials.scope !== 'SYNTHETIC_REAL_INFRASTRUCTURE' &&
      credentials.scope !== 'APPROVED_HOSTED_SYNTHETIC_ACCOUNTS'
    )
      throw new Error('R35 refuses unlabelled account provenance.');
    this.project = credentials.projects[engine];
    const actors = ['provider', 'seeker', 'outsider', 'payer', 'admin', 'recorder'] as const;
    if (new Set(actors.map((name) => this.project.accounts[name]?.userId)).size !== actors.length)
      throw new Error('R35 requires six independent role identities.');
    for (const effect of ['SUSPEND_SUBSCRIPTION', 'CANCEL_SUBSCRIPTION'] as const) {
      const item = this.project.purchases[effect];
      if (
        item?.effect !== effect ||
        item.intent?.method !== 'CASH_OFFICE' ||
        item.intent?.total?.currency !== 'XTS' ||
        item.intent?.total?.amountMinor !== '1000' ||
        item.intent.providerProfileId !== this.project.accounts.payer.profileId
      )
        throw new Error('R35 permits only bound synthetic XTS manual-payment fixtures.');
    }
  }
  async session(actor: Actor): Promise<Session> {
    const cached = this.sessions.get(actor);
    if (cached) return cached;
    const account = this.project.accounts[actor];
    if (!account?.userId || !account.email || !account.password)
      throw new Error('R35 actor fixture is incomplete.');
    const context = await this.browser.newContext({
      baseURL: WEB,
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'UTC',
      serviceWorkers: 'block',
      // Seed the initial preference before startup. A setup-only reload can
      // cancel the genuine anonymous session request while the app is mounting.
      storageState: {
        cookies: [],
        origins: [{ origin: WEB, localStorage: [{ name: 'hsm.lang', value: 'en' }] }],
      },
    });
    this.ownedContexts.add(context);
    const page = await context.newPage();
    this.readiness.set(actor, observeFailureReadiness(page, actor, API, WEB));
    page.on('pageerror', (error) => {
      this.faults.push('UNHANDLED_BROWSER_ERROR');
      try {
        const observed = captureBrowserFault(
          error,
          actor,
          this.engine,
          this.faultManifest,
          this.faultLifecyclePhase,
        );
        if (
          observed &&
          this.browserFaults.length < 8 &&
          !this.browserFaults.some((item) => JSON.stringify(item) === JSON.stringify(observed))
        )
          this.browserFaults.push(observed);
      } catch {
        // Diagnostics never replace or suppress the original recorded fault.
      }
    });
    page.on('response', (response) => {
      if (new URL(response.url()).origin === new URL(API).origin && response.status() >= 500)
        this.faults.push('API_SERVER_ERROR_' + response.status());
    });
    // Observe the real anonymous bootstrap before entering account credentials.
    // Later language and business journeys keep their own reload assertions.
    const [restored] = await Promise.all([
      page.waitForResponse(isCall('GET', '/v1/auth/session')),
      page.goto('/login'),
    ]);
    expect(restored.status()).toBe(200);
    expect(await restored.json()).toBeNull();
    const previous = privateJson<Delivery>(account.otpFile).id;
    // Respect the real ten-per-minute login ceiling without retrying failures.
    await new Promise((resolve) => setTimeout(resolve, 7_000));
    await page.locator('input[type="email"]').fill(account.email);
    await page.locator('input[type="password"]').fill(account.password);
    const challenge = page.waitForResponse(isCall('POST', '/v1/auth/login'));
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
    expect((await challenge).status()).toBe(200);
    let delivery: Delivery | undefined;
    await expect
      .poll(
        () => {
          delivery = privateJson<Delivery>(account.otpFile);
          return (
            delivery.id !== previous &&
            /^\d{6}$/u.test(delivery.code) &&
            delivery.createdAt !== null &&
            Date.now() - Date.parse(delivery.createdAt) < 60_000
          );
        },
        {
          timeout: 30_000,
          message: 'A new OTP must be actually delivered, not supplied by a response stub.',
        },
      )
      .toBe(true);
    await page.getByTestId('otp-input').fill(delivery!.code);
    const verified = page.waitForResponse(isCall('POST', '/v1/auth/verify-otp'));
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    expect((await verified).status()).toBe(200);
    const session: Session = { context, page, actor, account: { ...account, jar: newJar() } };
    await refreshJar(session);
    const me = await api<{ id: string }>(session.account.jar, '/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.id).toBe(account.userId);
    // The Node identity check does not await the browser's post-OTP session
    // refetch or its redirect. Do not hand a still-mounted login flow to a
    // caller that will immediately navigate or reload its business page.
    const landing = ACTOR_LANDING[actor];
    await expect(page).toHaveURL(
      (url) =>
        url.origin === new URL(WEB).origin &&
        (url.pathname === landing || url.pathname.startsWith(landing + '/')),
    );
    await expect(page.getByTestId('otp-input')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Log In', exact: true })).toHaveCount(0);
    this.sessions.set(actor, session);
    return session;
  }
  async failureReadiness() {
    return {
      pages: await Promise.all([...this.readiness.values()].map((observer) => observer.capture())),
    };
  }
  beginReadinessCase() {
    for (const observer of this.readiness.values()) observer.reset();
  }
  async close() {
    this.faultLifecyclePhase = 'CLOSING_CONTEXT';
    const results = await Promise.allSettled(
      [...this.ownedContexts].map((context) => context.close()),
    );
    if (results.some((result) => result.status === 'rejected'))
      throw new Error('R35 browser context cleanup failed.');
    let diagnostics = '';
    try {
      diagnostics = faultMarker(this.browserFaults, this.faultManifest);
    } catch {
      // The unchanged zero-fault assertion remains authoritative.
    }
    expect(
      this.faults,
      'Unhandled application errors and real API failures are never hidden by a successful click.' +
        diagnostics,
    ).toEqual([]);
  }
}
export const test = base.extend<{ readinessEvidence: void }, { world: World }>({
  readinessEvidence: [
    async ({ world }, provide, info) => {
      // The worker retains real sessions; diagnostic HTTP history belongs to this case only.
      world.beginReadinessCase();
      try {
        await provide();
      } finally {
        if (info.status !== info.expectedStatus) {
          try {
            info.annotations.push({
              type: 'r35-readiness',
              description: JSON.stringify(await world.failureReadiness()),
            });
          } catch {
            // Bounded diagnostics never replace the original failing assertion.
          }
        }
      }
    },
    { auto: true },
  ],
  world: [
    async ({ browser, browserName }, provide) => {
      const world = new World(browser, browserName);
      // Shared setup helpers still perform genuine HTTP. This transport guard
      // rejects redirects or an unapproved origin; it never replaces responses.
      const realFetch = globalThis.fetch;
      globalThis.fetch = (input, init) => {
        const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
        if (url.origin !== new URL(API).origin)
          throw new Error('R35 setup transport left its bound API origin.');
        return realFetch(input, {
          ...init,
          redirect: 'manual',
          signal: init?.signal
            ? AbortSignal.any([init.signal, AbortSignal.timeout(30_000)])
            : AbortSignal.timeout(30_000),
        });
      };
      try {
        await provide(world);
      } finally {
        globalThis.fetch = realFetch;
        await world.close();
      }
    },
    { scope: 'worker' },
  ],
});
