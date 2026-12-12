import type {
  FinancialOperationsSummaryV1,
  FinancialRecordsPageV1,
} from '@homeservicemarketplace/contracts';
import { test, expect, request, isCall } from './fixtures';

test('R35 admin finance: independent operator sees persisted payments and private role boundaries', async ({
  world,
}, info) => {
  const admin = await world.session('admin');
  const owner = await world.session('payer');
  const outsider = await world.session('outsider');
  const item = world.project.purchases.CANCEL_SUBSCRIPTION;
  const loaded = admin.page.waitForResponse(isCall('GET', '/v1/money/operations/summary'));
  await admin.page.goto('/admin/financial-operations');
  const response = await loaded;
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  const summary = (await response.json()) as FinancialOperationsSummaryV1;
  expect(summary.ledger.totals.some((total) => total.currency === 'XTS')).toBe(true);
  await expect(admin.page.getByTestId('financial-operations')).toBeVisible();
  await expect(admin.page.getByTestId('ledger-total-XTS')).toBeVisible();
  const detail = await request(admin, '/v1/money/operations/records/PAYMENT/' + item.intent.id);
  expect(detail.status).toBe(200);
  expect(detail.headers['cache-control']).toContain('no-store');
  const owned = await request(owner, '/v1/money/history/records/PAYMENT/' + item.intent.id);
  expect(owned.status).toBe(200);
  expect(
    (await request(outsider, '/v1/money/history/records/PAYMENT/' + item.intent.id)).status,
  ).toBe(404);
  expect((await request(owner, '/v1/money/operations/summary')).status).toBe(403);
  expect(
    (await request(outsider, '/v1/money/operations/records/PAYMENT/' + item.intent.id)).status,
  ).toBe(403);
  const listed = owner.page.waitForResponse(isCall('GET', '/v1/money/history/records'));
  await owner.page.goto('/provider/financial-history');
  expect((await listed).status()).toBe(200);
  await expect(owner.page.getByTestId('financial-operations')).toBeVisible();
  const page = await request<FinancialRecordsPageV1>(owner, '/v1/money/history/records?limit=50');
  expect(page.status).toBe(200);
  expect(page.body.items.map((row) => row.id)).toContain(item.intent.id);
  await admin.page.reload();
  await expect(admin.page.getByTestId('ledger-total-XTS')).toBeVisible();
  await info.attach('r35-admin-finance', {
    contentType: 'application/json',
    body: JSON.stringify({
      engine: info.project.name,
      paymentIntentId: item.intent.id,
      source: 'REAL_COLLECTION_AND_LEDGER',
      policy: 'SYNTHETIC_XTS_NOT_COMMERCIAL_APPROVAL',
      privateResponses: true,
      independentActors: true,
    }),
  });
});
