import type {
  AnnualCatalog,
  AnnualSandboxChange,
  AnnualSandboxView,
} from '@homeservicemarketplace/contracts';
import { expect } from '@playwright/test';
import { adminJar, api, REAL_API, type Account, type ApiResult } from './real-api';

type AdminCall = <T>(
  path: string,
  init?: { method?: string; body?: unknown },
) => Promise<ApiResult<T>>;

/**
 * Exercise the same plan resolver as the UI. Only new synthetic accounts on the
 * isolated local stack receive a simulation. Hosted journeys require an actual
 * paid fixture and must never mutate their subscription or the shared catalog.
 */
export async function grantPaidChat(
  provider: Account,
  planCode: 'pro' | 'business' = 'pro',
  call: AdminCall = async <T>(path: string, init?: { method?: string; body?: unknown }) =>
    api<T>(await adminJar(), path, init),
): Promise<void> {
  const scope = process.env.R35_EXECUTION_SCOPE;
  if (scope === 'AUTHORIZED_HOSTED') return;
  const synthetic =
    scope === 'ISOLATED_CI'
      ? process.env.RUN_DB_INTEGRATION === '1' &&
        process.env.NODE_ENV === 'test' &&
        process.env.APP_ENV === 'test' &&
        provider.email.startsWith('r35-') &&
        provider.email.endsWith('@example.test')
      : !scope && provider.email.endsWith('@itest.local');
  const loopback = (url: string) =>
    ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
  if (
    !synthetic ||
    !loopback(REAL_API) ||
    !process.env.DATABASE_URL ||
    !loopback(process.env.DATABASE_URL)
  ) {
    throw new Error('Chat plan fixtures require synthetic accounts and loopback services.');
  }

  const path = '/v1/admin/annual-plans';
  const catalog = await call<AnnualCatalog>(path);
  expect(catalog.status).toBe(200);
  expect(catalog.body.sandboxEnabled).toBe(true);
  const plan = catalog.body.plans.find((candidate) => candidate.code === planCode);
  if (!plan?.isActive || plan.annualPriceUsd <= 0)
    throw new Error('Missing paid chat fixture plan.');
  const result = await call<AnnualSandboxView>(
    path + '/sandbox/' + encodeURIComponent(provider.profileId),
    {
      method: 'POST',
      body: {
        action: 'GRANT',
        expectedVersion: 0,
        planCode,
        planVersion: plan.version,
        durationDays: 1,
        reason: 'Isolated browser test of paid request messaging',
      } satisfies AnnualSandboxChange,
    },
  );
  expect(result.status).toBe(200);
  expect(result.body).toMatchObject({
    provider: { id: provider.profileId },
    current: { code: planCode },
    simulation: { endsAt: expect.any(String) },
  });
}
