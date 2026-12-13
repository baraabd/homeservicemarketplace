import { expect } from '@playwright/test';
import type { AnnualCatalog, AnnualPlan } from '@homeservicemarketplace/contracts';
import type { ApiResult } from './real-api';

type CatalogCall = <T>(
  path: string,
  init?: { method?: string; body?: unknown },
) => Promise<ApiResult<T>>;

/**
 * The serial cross-role tests need a real notification and a real eligible bid
 * immediately after publication. Exercise the versioned admin API only in the
 * isolated local test stack and restore the same rule with optimistic locking.
 * Hosted certification never changes its target's settings.
 */
export async function instantMapFixture(call: CatalogCall): Promise<() => Promise<void>> {
  const env = process.env;
  const scope = env.R35_EXECUTION_SCOPE;
  const certification =
    scope === 'ISOLATED_CI' &&
    env.RUN_DB_INTEGRATION === '1' &&
    env.NODE_ENV === 'test' &&
    env.APP_ENV === 'test';
  const realRoutes =
    !scope &&
    env.CI === 'true' &&
    env.E2E_REAL_API === 'http://127.0.0.1:4010' &&
    env.E2E_MAILPIT === 'http://127.0.0.1:8025' &&
    env.DATABASE_URL &&
    ['localhost', '127.0.0.1'].includes(new URL(env.DATABASE_URL).hostname);
  if (
    (!certification && !realRoutes) ||
    !env.E2E_REAL_API ||
    new URL(env.E2E_REAL_API).hostname !== '127.0.0.1'
  )
    return async () => {};

  const path = '/v1/admin/annual-plans';
  const catalog = await call<AnnualCatalog>(path);
  expect(catalog.status).toBe(200);
  const basic = catalog.body.plans.find((plan) => plan.code === 'basic');
  if (!basic) throw new Error('No Basic plan in the isolated test catalog');
  if (!basic.mapDelayMinutes) return async () => {};

  const change = async (version: number, mapDelayMinutes: number, reason: string) => {
    const plan = { ...basic, version, mapDelayMinutes };
    const response = await call<AnnualPlan>(path + '/basic', {
      method: 'PUT',
      body: { plan, reason },
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ...plan, version: version + 1 });
  };
  await change(basic.version, 0, 'Test immediate publication in the isolated marketplace');
  return async () =>
    change(
      basic.version + 1,
      basic.mapDelayMinutes,
      'Restore the isolated catalog after publication',
    );
}
